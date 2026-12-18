// Servers on the network and their shared folders: what the Mac's commands print, read as the user sees it; the
// password reaching them only through what they read; and /sync from a server found on the network to a folder on one
// of its shared folders, with a fake `dns-sd`, `smbutil`, `osascript` and `mount` and the real `script`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { ends, settled, until } from "../../../test/support/time.mjs";

const home = temporarySync("sync-servers-");
const agentDir = join(home, "agent");
const bin = join(home, "bin");
const log = join(home, "commands.log");
const table = join(home, "mounts.txt");
const point = join(home, "Volumes", "Pi files");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PATH = `${bin}:${process.env.PATH}`;
Object.assign(process.env, { FAKE_LOG: log, FAKE_TABLE: table, FAKE_POINT: point });

const { readServers, readShares, userOn, isShare, findServers, listShares, connectShare } = await import("../servers.ts");
const { default: extension } = await import("../index.ts");
const { openSync } = await import("../pages.ts");
const { syncAll } = await import("../service.ts");

const mac = process.platform === "darwin";
const LIST = [
  "Share                                           Type    Comments",
  "-------------------------------",
  "Pi files                                        Disk    ",
  "工作                                          Disk    ",
  "IPC$                                            Pipe    IPC Service ()",
  "printer                                         Printer ",
  "admin$                                          Disk    ",
  "",
  "5 shares listed",
].join("\n");

/** The fake commands: each writes what it was given to the log, so that a test sees every argument. */
function fakes() {
  rmSync(bin, { recursive: true, force: true });
  mkdirSync(bin, { recursive: true });
  const write = (name, text) => { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); };
  write("dns-sd", `#!/bin/sh
echo "dns-sd $*" >> "$FAKE_LOG"
echo "Browsing for _smb._tcp.local."
echo " 6:04:00.047  Add        3   6 local.               _smb._tcp.           My NAS"
echo " 6:04:00.047  Add        2   6 local.               _smb._tcp.           Nas"
exec sleep 60
`);
  // Asks for the password only in a terminal, as smbutil does; with -N it never asks.
  write("smbutil", `#!/bin/sh
echo "smbutil $*" >> "$FAKE_LOG"
if [ "$2" = "-N" ]; then
  if [ -n "$FAKE_SESSION" ]; then printf '%s\\n' "$FAKE_LIST"; exit 0; fi
  echo "smbutil: server rejected the authentication: Authentication error" >&2; exit 77
fi
if [ -n "$FAKE_SESSION" ]; then printf '%s\n' "$FAKE_LIST"; exit 0; fi
# As readpassphrase does: echo off first, then the question, so that nothing typed after it is lost.
stty -echo < /dev/tty
printf 'Password for %s: ' "\${3#*@}" > /dev/tty
IFS= read -r typed < /dev/tty; stty echo < /dev/tty; [ -n "$FAKE_PAUSE" ] || echo > /dev/tty
echo "typed $typed" >> "$FAKE_LOG"
if [ -n "$FAKE_FAIL" ]; then printf '%s' "$FAKE_FAIL" >&2; exit 1; fi
if [ -n "$FAKE_AGAIN" ]; then
  stty -echo < /dev/tty; printf 'Password for %s: ' "\${3#*@}" > /dev/tty
  IFS= read -r again < /dev/tty; stty echo < /dev/tty; echo "typed again $again" >> "$FAKE_LOG"; exit 77
fi
if [ "$typed" = "right horse" ]; then
  # A slow server: the end of the question's line and the list's first lines come at once, the rest a moment later.
  # Whatever reaches the terminal meanwhile is echoed between the lines.
  if [ -n "$FAKE_PAUSE" ]; then printf '\\n%s\\n' "$(printf '%s\\n' "$FAKE_LIST" | head -n 3)" > /dev/tty; sleep 1
  else printf '%s\\n' "$FAKE_LIST" | head -n 3; fi
  printf '%s\\n' "$FAKE_LIST" | tail -n +4; exit 0
fi
echo "smbutil: server rejected the authentication: Authentication error" >&2; exit 77
`);
  write("osascript", `#!/usr/bin/env node
const { appendFileSync, readFileSync, mkdirSync } = require("node:fs");
appendFileSync(process.env.FAKE_LOG, "osascript " + process.argv.slice(2, 4).join(" ") + "\\n");
const given = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(process.env.FAKE_LOG, "stdin " + JSON.stringify(given) + "\\n");
if (process.env.FAKE_CODE) { console.log(process.env.FAKE_CODE); process.exit(0); }
if (given.password !== "right horse" && !process.env.FAKE_SESSION) { console.log("80"); process.exit(0); }
mkdirSync(process.env.FAKE_POINT, { recursive: true });
// The mount table may name the server otherwise than it was asked for: by its address, say.
const source = given.url.replace(/^smb:\\/\\/[^/]+/, (whole) => "//" + given.user + "@" + (process.env.FAKE_HOST || whole.slice(6)));
// Another program may connect a share of the same name of another server meanwhile.
if (process.env.FAKE_ALSO) appendFileSync(process.env.FAKE_TABLE, process.env.FAKE_ALSO + "\\n");
appendFileSync(process.env.FAKE_TABLE, source + " on " + process.env.FAKE_POINT + " (smbfs, nodev, nosuid, mounted by me)\\n");
console.log("0");
`);
  write("mount", `#!/bin/sh
echo "/dev/disk3s1 on / (apfs, local, journaled)"
cat "$FAKE_TABLE" 2>/dev/null
exit 0
`);
}

test.beforeEach(() => {
  for (const path of [agentDir, log, table, point]) rmSync(path, { recursive: true, force: true });
  mkdirSync(agentDir, { recursive: true });
  delete process.env.FAKE_SESSION;
  delete process.env.FAKE_FAIL;
  delete process.env.FAKE_PAUSE;
  delete process.env.FAKE_AGAIN;
  delete process.env.FAKE_CODE;
  process.env.FAKE_LIST = LIST;
  fakes();
});

test("the servers Bonjour announces: added, removed, and whether more answers follow at once", () => {
  const add = (flags, name) => ` 6:04:00.047  Add        ${flags}   6 local.               _smb._tcp.           ${name}`;
  assert.deepEqual(readServers(["Browsing for _smb._tcp.local.", "DATE: ---Tue 08 Dec 2026---", " 6:04:00.047  ...STARTING..."].join("\n")), { names: [], settled: false });
  assert.deepEqual(readServers([add(3, "Nas"), add(3, "My NAS")].join("\n")), { names: ["Nas", "My NAS"], settled: false });
  assert.deepEqual(readServers([add(3, "Nas"), add(2, "Nas")].join("\n")), { names: ["Nas"], settled: true });
  assert.deepEqual(readServers([add(3, "Nas"), add(2, "My NAS"), " 6:05:00.000  Rmv        0   6 local.               _smb._tcp.           Nas"].join("\n")), { names: ["My NAS"], settled: true });
  // A name with a control character, which a terminal reads as a command, is not shown.
  assert.deepEqual(readServers([add(3, "Nas"), add(2, "Bad\x1b[2J")].join("\n")), { names: ["Nas"], settled: true });
});

test("the shared folders smbutil lists: disks only, names with spaces and other scripts whole, hidden ones left out", () => {
  assert.deepEqual(readShares(LIST), ["Pi files", "工作"]);
  assert.deepEqual(readShares(`Password for nas: \r\n${LIST.replace(/\n/g, "\r\n")}`), ["Pi files", "工作"]);
  const long = "A folder with a name longer than the column of 48";
  assert.deepEqual(readShares(`---------\n${long} Disk    comment\nMy Disk Files                                   Disk    Disk space\n`), [long, "My Disk Files"]);
  // Longer names with spaces after the column, or none at all, are whole too.
  const spaced = "A shared folder whose name goes on past the column and has spaces";
  const solid = "Ashareduponwhichnospaceisfoundalongitsnamethatislong";
  assert.deepEqual(readShares(`---------\n${spaced} Disk    \n${solid} Disk    \n`), [spaced, solid]);
  // A name with a control character, which a terminal reads as a command, is not shown.
  assert.deepEqual(readShares(`---------\n${"Bad\x1b]52;c;eA==\x07".padEnd(48)}Disk    \n`), []);
  assert.deepEqual(readShares("---------\n\n0 shares listed"), []);
  assert.equal(readShares("smbutil: server rejected the authentication: Authentication error"), undefined);
});

test("a connected share: which user it is connected as, and whether it is a given share of a server", () => {
  const mounts = [
    { source: "//sam@Nas._smb._tcp.local/Pi files", point: "/Volumes/Pi files", type: "smbfs" },
    { source: "//other.local/data", point: "/Volumes/data", type: "smbfs" },
  ];
  assert.equal(userOn("nas._smb._tcp.local", mounts), "sam");
  assert.equal(userOn("other.local", mounts), undefined);
  assert.equal(userOn("nowhere.local", mounts), undefined);
  assert.ok(isShare(mounts[0], "Nas._smb._tcp.local", "pi files"));
  assert.ok(!isShare(mounts[0], "Nas._smb._tcp.local", "Pi"));
  assert.ok(isShare(mounts[1], "other.local", "data"));
  // A user name with an @ of its own, and the same server reached as name.local.
  const mail = [{ source: "//alice@example.com@Nas.local/Pi files", point: "/Volumes/Pi files", type: "smbfs" }];
  assert.equal(userOn("Nas._smb._tcp.local", mail), "alice@example.com");
  assert.ok(isShare(mail[0], "Nas._smb._tcp.local", "Pi files"));
  assert.ok(!isShare(mail[0], "Pan._smb._tcp.local", "Pi files"));
});

test("on a Mac, searching stops once the first answers are in, and each server can be connected", { skip: !mac }, async (t) => {
  // The time limit never comes: only the answers end the search.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(await ends(findServers(), "the search"), [{ name: "My NAS", host: "My NAS._smb._tcp.local", canConnect: true }, { name: "Nas", host: "Nas._smb._tcp.local", canConnect: true }]);
});

test("the password is typed where smbutil asks for it and given to NetFS on stdin, never as an argument", { skip: !mac }, async () => {
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", undefined), { failed: "sign-in" });
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "wrong"), { failed: "sign-in" });
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { shares: ["Pi files", "工作"] });
  assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "wrong"), { failed: "sign-in" });
  assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "right horse"), { source: "//sam@Nas._smb._tcp.local/Pi files", point, type: "smbfs" });
  const said = readFileSync(log, "utf8").split("\n");
  assert.deepEqual(said.filter((line) => line.startsWith("typed ")), ["typed wrong", "typed right horse"]);
  const argv = said.filter((line) => /^(smbutil|osascript) /.test(line));
  assert.equal(argv.length, 5, said.join("\n"));
  for (const line of argv) assert.ok(!/wrong|horse/.test(line), line);
  assert.ok(said.includes('stdin {"url":"smb://Nas._smb._tcp.local/Pi%20files","user":"sam","password":"right horse"}'), said.join("\n"));
});

test("with a password, a list printed slowly comes whole: nothing typed into the terminal lands in the middle of it", { skip: !mac }, async () => {
  process.env.FAKE_PAUSE = "1";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { shares: ["Pi files", "工作"] });
});

test("smbutil asking for the password a second time is a sign-in that failed, and nothing more is typed", { skip: !mac }, async () => {
  process.env.FAKE_AGAIN = "1";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { failed: "sign-in" });
  assert.deepEqual(readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("typed")), ["typed right horse"]);
});

test("a computer already signed in to the server lists and connects its shares with no password", { skip: !mac }, async () => {
  process.env.FAKE_SESSION = "1";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", undefined), { shares: ["Pi files", "工作"] });
  // A password typed anyway: smbutil does not ask, and the list still comes.
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "anything"), { shares: ["Pi files", "工作"] });
  assert.equal((await connectShare("Nas._smb._tcp.local", "Pi files", "sam", undefined)).point, point);
});

const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const TAB = "\t";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const row = (lines, text) => lines.find((line) => line.includes(text));
const text = (lines) => lines.join(" ").replace(/[│╭╮╰╯─]/g, " ").replace(/\s+/g, " ");

async function opened() {
  try { initTheme(); } catch { /* already */ }
  let command;
  extension({ on() {}, events: { on() {}, emit() {} }, registerCommand: (_name, options) => { command = options; } });
  const terminal = piScreen({ rows: 40, width: 110 });
  let closed = false;
  const page = command.handler("", { mode: "tui", hasUI: true, cwd: "/work/project", ui: terminal.ui }).finally(() => { closed = true; });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  // The network page reads the mount table again when it comes back: each Esc waits for the page before it to go.
  const close = async () => {
    while (!closed) {
      const before = shown().join("\n");
      terminal.press(ESC);
      await until(() => closed || shown().join("\n") !== before, "the page before");
    }
    await ends(page, "the page");
  };
  return { go, shown, close, terminal };
}

test("with a password, why the server was not opened is read from what smbutil said went wrong, not from its question", { skip: !mac }, async () => {
  process.env.FAKE_FAIL = "smbutil: server connection failed: No route to host\n";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { failed: "network" });
  process.env.FAKE_FAIL = "smbutil: server rejected the authentication: Authentication error\n";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { failed: "sign-in" });
  // Something a terminal printed may come first on the line.
  process.env.FAKE_FAIL = "^D\b\bsmbutil: server connection failed: Host is down\n";
  assert.deepEqual(await listShares("Nas._smb._tcp.local", "sam", "right horse"), { failed: "network" });
});

test("with a password, the reading ends when smbutil does, whatever it said; a server's name is escaped for it", { skip: !mac }, async (t) => {
  // The time limit never comes: only the end of smbutil ends the reading.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  process.env.FAKE_FAIL = "something unexpected, with no end of line";
  assert.deepEqual(await ends(listShares("My NAS@home._smb._tcp.local", "alice@example.com", "right horse"), "the reading"), { failed: "failed" });
  assert.ok(readFileSync(log, "utf8").includes("smbutil view //alice%40example.com@My%20NAS%40home._smb._tcp.local"), readFileSync(log, "utf8"));
});

test("a share that the mount table names by another host is found as the one that was not mounted before", { skip: !mac }, async () => {
  process.env.FAKE_HOST = "192.168.1.9";
  try {
    assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "right horse"), { source: "//sam@192.168.1.9/Pi files", point, type: "smbfs" });
  } finally { delete process.env.FAKE_HOST; }
});

test("a share that cannot be connected because this computer is off the network is said to be out of reach", { skip: !mac }, async () => {
  // The network is down (50), or there is no way to it (51).
  for (const code of ["50", "51"]) {
    process.env.FAKE_CODE = code;
    assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "right horse"), { failed: "network" }, code);
  }
});

test("a command still running when Pi ends is stopped with it", { skip: !mac }, async () => {
  const pidFile = join(home, "smbutil.pid");
  rmSync(pidFile, { force: true });
  writeFileSync(join(bin, "smbutil"), `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 86400\n`);
  chmodSync(join(bin, "smbutil"), 0o755);
  const servers = new URL("../servers.ts", import.meta.url).href;
  const pi = spawn(process.execPath, ["--input-type=module", "-e", `
    import { existsSync, watch } from "node:fs";
    const { listShares } = await import(${JSON.stringify(servers)});
    // Pi ends once smbutil has started.
    watch(${JSON.stringify(home)}, () => { if (existsSync(${JSON.stringify(pidFile)})) process.exit(0); });
    listShares("Nas._smb._tcp.local", "sam");
  `], { stdio: "ignore" });
  await new Promise((done) => pi.on("exit", done));
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    await until(() => !alive(), "smbutil stopped with Pi");
  } finally { if (alive()) process.kill(pid, "SIGKILL"); }
});

test("a share of the same name that another program connects meanwhile, of another server, is not taken for this one", { skip: !mac }, async () => {
  process.env.FAKE_ALSO = `//bob@Other._smb._tcp.local/Pi files on ${point}-1 (smbfs, nodev, nosuid, mounted by me)`;
  try {
    assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "right horse"), { source: "//sam@Nas._smb._tcp.local/Pi files", point, type: "smbfs" });
    // When the table names this server by its address too, neither is known to be this one: none is guessed.
    rmSync(table, { force: true });
    process.env.FAKE_HOST = "192.168.1.9";
    assert.deepEqual(await connectShare("Nas._smb._tcp.local", "Pi files", "sam", "right horse"), { failed: "failed" });
  } finally { delete process.env.FAKE_ALSO; delete process.env.FAKE_HOST; }
});

test("/sync: a server on the network, its sign-in with the password hidden, a shared folder connected, then a folder on it", { skip: !mac }, async () => {
  const view = await opened();
  await view.go(DOWN, DOWN, ENTER);
  const network = await until(() => row(view.shown(), "Nas") && view.shown(), () => `the servers found\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  assert.ok(text(network).includes("On this network"), network.join("\n"));
  assert.ok(row(network, "My NAS"), network.join("\n"));
  // Nas is the second server. With no password, the server refuses: the sign-in page follows.
  await view.go(DOWN, ENTER);
  const signIn = await until(() => text(view.shown()).includes("Sign in to Nas") && view.shown(), () => `the sign-in page\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  assert.match(row(signIn, "Password"), /Password\s+not set/, signIn.join("\n"));
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("User name on Nas"), () => `the user name box\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  await view.go("sam", ENTER);
  await until(() => /User name\s+sam/.test(row(view.shown(), "User name") ?? ""), () => `the user name\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  await view.go(DOWN, ENTER);
  await until(() => text(view.shown()).includes("Password on Nas"), () => `the password box\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  const typing = await view.go("right horse");
  assert.ok(!text(typing).includes("right horse"), typing.join("\n"));
  assert.ok(text(typing).includes("•••••••••••"), typing.join("\n"));
  await view.go(ENTER);
  await until(() => /Password\s+set/.test(row(view.shown(), "Password") ?? ""), () => `the password typed\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  await view.go(TAB, ENTER);
  const shares = await until(() => text(view.shown()).includes("Shared folders on Nas") && view.shown(), () => `the shared folders\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  assert.ok(row(shares, "Pi files") && row(shares, "工作") && !row(shares, "IPC$"), shares.join("\n"));
  await view.go(ENTER);
  await until(() => text(view.shown()).includes(`Folder on ${point} to sync with`), () => `the folder picker on the share\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  assert.ok(existsSync(point));
  assert.ok(!view.terminal.saw("right horse"));
  await view.close();
  for (const line of readFileSync(log, "utf8").split("\n").filter((one) => /^(smbutil|osascript) /.test(one))) assert.ok(!line.includes("horse"), line);
});

test("/sync: a server the computer is signed in to already shows its shared folders at once", { skip: !mac }, async () => {
  process.env.FAKE_SESSION = "1";
  const view = await opened();
  await view.go(DOWN, DOWN, ENTER);
  await until(() => row(view.shown(), "Nas"), () => `the servers found\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  await view.go(DOWN, ENTER);
  const shares = await until(() => text(view.shown()).includes("Shared folders on Nas") && view.shown(), () => `the shared folders\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  assert.ok(row(shares, "Pi files"), shares.join("\n"));
  await view.close();
});


test("/sync off a Mac: a server found on the network is a row that says where to connect it", async () => {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 40, width: 110 });
  const find = async () => [{ name: "Nas", host: "Nas.local", address: "Nas.local", canConnect: false }];
  const page = openSync({ mode: "tui", hasUI: true, ui: terminal.ui }, agentDir, () => new Date(0), { run: (options) => syncAll(agentDir, options), handled: () => false }, find);
  await settled();
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return terminal.shown().map(strip); };
  await go(DOWN, DOWN, ENTER);
  const network = await until(() => row(terminal.shown().map(strip), "Nas") && terminal.shown().map(strip), "the servers found");
  assert.ok(text(network).includes("On this network"), network.join("\n"));
  assert.match(row(network, "Nas"), /Nas\s+Nas\.local/, network.join("\n"));
  assert.ok(text(network).includes("Connect to it in your file manager"), network.join("\n"));
  await go(ENTER);
  await until(() => terminal.saw("Connect to Nas.local in your file manager."), "the notice");
  for (let at = 0; at < 3; at++) await go(ESC);
  await ends(page, "the page");
});

test("/sync: a server with no shared folder for this user without a password asks for another user name", { skip: !mac }, async () => {
  process.env.FAKE_SESSION = "1";
  process.env.FAKE_LIST = "Share                                           Type    Comments\n-------------------------------\n\n0 shares listed";
  const view = await opened();
  await view.go(DOWN, DOWN, ENTER);
  await until(() => row(view.shown(), "Nas"), () => `the servers found\n${view.shown().join("\n")}`);
  await view.go(DOWN, ENTER);
  await until(() => text(view.shown()).includes("Sign in to Nas"), () => `the sign-in page\n${view.shown().join("\n")}\n${readFileSync(log, "utf8")}`);
  await view.close();
});
