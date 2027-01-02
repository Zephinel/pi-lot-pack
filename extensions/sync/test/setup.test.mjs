// Adding a location: what the user types read as a repository, the ways tried and which one is taken, what a
// location signs in with (kept for it alone, given to git for its URL alone, never in a command line), and the
// network shares read from a mount table. No test reads this computer's SSH settings or signs in anywhere.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { KEY, secretsIn, signInFor, TOKEN, URL_FILE } from "../drivers/git.ts";
import { findWay, firstConnect, forgetSignIn, httpsUrlOf, isSshAlias, keepSignIn, keyPage, newKey, readRepository, saveToken, sshAliasesOf, sshHostNames, tokenPage, waysThrough, waysTo } from "../drivers/git-setup.ts";
import { mounted } from "../drivers/fs.ts";
import { folderOptions, mountOf, readMounts, unconnected, volumeOf } from "../mounts.ts";
import { runsAsCode, setsPermissions } from "../templates.ts";

test("what is typed is read as a repository: GitHub's short form and web links, SSH, HTTPS on other servers, a folder", () => {
  const home = "/home/me";
  assert.deepEqual(readRepository("your-name/pi-settings", home), { url: "https://github.com/your-name/pi-settings.git", kind: "https", host: "github.com", path: "your-name/pi-settings.git", github: true, name: "pi-settings" });
  assert.deepEqual(readRepository("https://github.com/your-name/pi-settings/tree/dev/sub", home), { url: "https://github.com/your-name/pi-settings.git", kind: "https", host: "github.com", path: "your-name/pi-settings.git", github: true, name: "pi-settings", branch: "dev/sub" });
  assert.equal(readRepository("https://github.com/your-name/pi-settings.git", home).url, "https://github.com/your-name/pi-settings.git");
  assert.deepEqual(readRepository("git@github.com:your-name/pi-settings.git", home), { url: "git@github.com:your-name/pi-settings.git", kind: "ssh", host: "github.com", path: "your-name/pi-settings.git", github: true, name: "pi-settings" });
  assert.deepEqual(readRepository("work-gh:team/settings.git", home), { url: "work-gh:team/settings.git", kind: "ssh", host: "work-gh", path: "team/settings.git", github: false, name: "settings" });
  assert.deepEqual(readRepository("ssh://git@nas.local:2222/srv/pi.git", home), { url: "ssh://git@nas.local:2222/srv/pi.git", kind: "ssh", host: "nas.local", path: "srv/pi.git", github: false, name: "pi" });
  assert.deepEqual(readRepository("https://gitlab.com/team/pi-settings.git/", home), { url: "https://gitlab.com/team/pi-settings.git", kind: "https", host: "gitlab.com", path: "team/pi-settings.git", github: false, name: "pi-settings" });
  assert.deepEqual(readRepository("~/repos/pi.git", home), { url: "/home/me/repos/pi.git", kind: "local", github: false, name: "pi" });
  // A sign-in written into the URL is refused: it would be in the settings file and in every command line.
  assert.equal(readRepository("https://me:secret@github.com/me/pi.git", home), "sign-in");
  assert.equal(readRepository("https://ghp_abc@gitlab.com/me/pi.git", home), "sign-in");
  for (const typed of ["", "  ", "pi settings", "-u/x", "https://github.com/only-owner", "C:\\repos\\pi", "hello"]) assert.equal(readRepository(typed, home), undefined, typed);
});

test("the ways are tried with what this computer has first: the URL typed, SSH, GitHub's SSH on 443, the SSH names of the server", () => {
  const github = readRepository("your-name/pi-settings");
  assert.deepEqual(waysTo(github, ["gh-work", "gh-home"]), [
    "https://github.com/your-name/pi-settings.git",
    "git@github.com:your-name/pi-settings.git",
    "ssh://git@ssh.github.com:443/your-name/pi-settings.git",
    "git@gh-work:your-name/pi-settings.git",
    "git@gh-home:your-name/pi-settings.git",
  ]);
  // Port 443 is GitHub's alone; another server is tried as typed and by its SSH names.
  assert.deepEqual(waysTo(readRepository("git@gitlab.com:team/pi.git"), []), ["git@gitlab.com:team/pi.git"]);
  assert.deepEqual(waysTo(readRepository("/srv/pi.git"), ["x"]), ["/srv/pi.git"]);
  assert.deepEqual(waysTo(readRepository("git@github.com:me/pi.git"), []), ["git@github.com:me/pi.git", "ssh://git@ssh.github.com:443/me/pi.git", "https://github.com/me/pi.git"]);
});

test("the SSH names of a config file are the Host names without a pattern", () => {
  assert.deepEqual(sshHostNames("Host gh-work gh-home\n  HostName github.com\nHost *\n  User x\nhost  nas !bad *.local\nMatch host x\nHost me@gh -x 2001:db8::1 a/b g gh.com-work\n"), ["gh-work", "gh-home", "nas", "gh.com-work"], "and not what Git would read as something else");
});

/** git as a test answers: by URL, what reading and the write check say. */
function fakeGit(answers) {
  const calls = [];
  const run = async (args, env) => {
    calls.push({ args, env });
    if (args.includes("init")) return { code: 0, stdout: "", stderr: "" };
    const url = args.includes("ls-remote") ? args.at(-2) : args.at(-2);
    const answer = answers[url] ?? { read: { code: 128, stderr: "fatal: Could not resolve host: x" } };
    return args.includes("ls-remote") ? { code: 0, stdout: "", stderr: "", ...answer.read } : { code: 0, stdout: "", stderr: "", ...(answer.write ?? {}) };
  };
  return { run, calls };
}

test("an SSH name of GitHub's port 443 server is a name of GitHub, and the other way round", async () => {
  const home = temporarySync("sync-ssh-names-");
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".ssh/config"), "Host github.com gh-443 gh-22 nas gone\n  User git\n");
  const serverOf = async (name) => ({ "gh-443": "ssh.github.com", "gh-22": "github.com", nas: "nas.local", "github.com": "github.com" })[name];
  assert.deepEqual(await sshAliasesOf("github.com", home, serverOf), ["gh-443", "gh-22"]);
  assert.deepEqual(await sshAliasesOf("ssh.github.com", home, serverOf), ["github.com", "gh-443", "gh-22"]);
  assert.deepEqual(await sshAliasesOf("nas.local", home, serverOf), ["nas"]);
  assert.deepEqual(await sshAliasesOf("github.com", join(home, "none"), serverOf), []);
});

test("a name of the SSH config is an alias when SSH connects to another server for it", async () => {
  const home = temporarySync("sync-ssh-alias-");
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".ssh/config"), "Host GitHub.com-work gitlab.com\n");
  const serverOf = async (name) => ({ "GitHub.com-work": "ssh.github.com", "gitlab.com": "gitlab.com" })[name];
  assert.equal(await isSshAlias("github.com-work", home, serverOf), true);
  assert.equal(await isSshAlias("gitlab.com", home, serverOf), false, "a server with settings of its own");
  assert.equal(await isSshAlias("gitlab.com", home, async () => undefined), false, "no ssh to ask: a token is still offered");
  assert.equal(await isSshAlias("nas.local", home, serverOf), false);
});

test("a repository through an SSH name that the user chose: the name's own user, then git; a path from the root stays one", () => {
  const through = (typed) => waysThrough(readRepository(typed), "work");
  for (const typed of ["me/pi", "git@github.com:me/pi.git", "ssh://git@ssh.github.com:443/me/pi.git"]) assert.deepEqual(through(typed), ["git@work:me/pi.git"], typed);
  assert.deepEqual(through("git@gitlab.com:team/pi.git"), ["work:team/pi.git", "git@work:team/pi.git"]);
  assert.deepEqual(through("nas:/srv/pi.git"), ["work:/srv/pi.git", "git@work:/srv/pi.git"]);
  assert.deepEqual(through("ssh://git@nas.local:2222/srv/pi.git"), ["work:/srv/pi.git", "git@work:/srv/pi.git"]);
  assert.deepEqual(through("ssh://git@nas.local/~/pi.git"), ["work:~/pi.git", "git@work:~/pi.git"]);
});

test("the first way that reads and is not refused a write is taken, with the repository's branch", async () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  const ways = ["https://github.com/me/pi.git", "git@github.com:me/pi.git", "gh-work:me/pi.git"];
  const { run, calls } = fakeGit({
    // Read without a sign-in (a public repository), refused the write: the next way is tried.
    "https://github.com/me/pi.git": { read: { stdout: "ref: refs/heads/trunk\tHEAD\nabc\tHEAD\n" }, write: { code: 128, stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" } },
    "git@github.com:me/pi.git": { read: { code: 128, stderr: "ERROR: Repository not found." } },
    "gh-work:me/pi.git": { read: { stdout: "ref: refs/heads/trunk\tHEAD\n" }, write: { code: 0 } },
  });
  assert.deepEqual(await findWay(ways, folder, run), { url: "gh-work:me/pi.git", branch: "trunk" });
  const pushes = calls.filter((call) => call.args.includes("push"));
  assert.ok(pushes.every((call) => call.args.includes("--dry-run") && /^:refs\/heads\/pi-lot-pack-check-/.test(call.args.at(-1))), "the write check removes a branch that is not there, as a dry run");
});

test("a write check that fails for a reason not known as a refusal does not stop the way", async () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  const { run } = fakeGit({ "git@nas:pi.git": { read: { stdout: "" }, write: { code: 1, stderr: "fatal: the receiving end does not support --dry-run" } } });
  assert.deepEqual(await findWay(["git@nas:pi.git"], folder, run), { url: "git@nas:pi.git" });
});

test("when no way works, the reason that helps most is said: can read but not write, then an unknown server key, then no access", async () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  const refused = { read: { stdout: "" }, write: { code: 128, stderr: "ERROR: Permission to me/pi.git denied to other." } };
  const hostKey = { read: { code: 128, stderr: "Host key verification failed." } };
  const missing = { read: { code: 128, stderr: "remote: Repository not found." } };
  const offline = { read: { code: 128, stderr: "ssh: Could not resolve host github.com" } };
  const failed = async (answers) => (await findWay(Object.keys(answers), folder, fakeGit(answers).run)).failed;
  assert.equal(await failed({ a: missing, b: refused, c: hostKey }), "read-only");
  assert.equal(await failed({ a: missing, b: hostKey }), "host-key");
  assert.equal(await failed({ a: offline, b: missing }), "no-access");
  assert.equal(await failed({ a: offline }), "network");
  assert.equal(await failed({ a: { read: { code: 128, stderr: "fatal: unable to access 'https://x/': Failed to connect to x port 443 after 3 ms: Couldn't connect to server" } } }), "network");
  assert.equal(firstConnect("ssh://git@ssh.github.com:443/me/pi.git"), "ssh -T -p 443 git@ssh.github.com");
  assert.equal(firstConnect("git@github.com:me/pi.git"), "ssh -T git@github.com");
});

test("a check stopped while a way is read says nothing and tries no other way", async () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  const stop = new AbortController();
  const { run, calls } = fakeGit({});
  const stopping = async (args, env, signal) => { if (args.includes("ls-remote")) stop.abort(); return run(args, env, signal); };
  assert.equal(await findWay(["a:x", "b:x"], folder, stopping, stop.signal), undefined);
  assert.deepEqual(calls.filter((call) => call.args.includes("ls-remote")).map((call) => call.args.at(-2)), ["a:x"]);
  assert.equal(calls.filter((call) => call.args.includes("push")).length, 0);
});

test("a check gives up on an SSH server that does not answer, unless this computer has an SSH command of its own", async () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  const before = process.env.GIT_SSH_COMMAND;
  try {
    delete process.env.GIT_SSH_COMMAND;
    const plain = fakeGit({});
    await findWay(["git@nas:pi.git"], folder, plain.run);
    assert.equal(plain.calls.find((call) => call.args.includes("ls-remote")).env.GIT_SSH_COMMAND, "ssh -o ConnectTimeout=10 -o BatchMode=yes");
    process.env.GIT_SSH_COMMAND = "my-ssh -F mine";
    const mine = fakeGit({});
    await findWay(["git@nas:pi.git"], folder, mine.run);
    assert.equal(mine.calls.find((call) => call.args.includes("ls-remote")).env.GIT_SSH_COMMAND, "my-ssh -F mine");
  } finally {
    if (before === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = before;
  }
});

test("a token is kept for its location alone, readable by this user only, and git gets it for that URL alone, never in a command line", { skip: process.platform === "win32" }, () => {
  const folder = join(temporarySync("sync setup's folder "), "target");
  const url = "https://github.com/me/pi.git";
  saveToken(folder, url, "x-access-token", "github_pat_SECRET");
  assert.equal(statSync(join(secretsIn(folder), TOKEN)).mode & 0o777, 0o600);
  assert.equal(statSync(secretsIn(folder)).mode & 0o777, 0o700);
  const { args, env } = signInFor(url, folder);
  assert.ok(!args.join(" ").includes("SECRET") && !Object.values(env).join(" ").includes("SECRET"), "the token is read from its file");
  const fill = (asked) => spawnSync("git", [...args, "credential", "fill"], { input: `url=${asked}\n\n`, env, encoding: "utf8" });
  assert.match(fill(url).stdout, /^username=x-access-token$/m);
  assert.match(fill(url).stdout, /^password=github_pat_SECRET$/m);
  for (const other of ["https://github.com/me/other.git", "https://gitlab.com/me/pi.git", "http://github.com/me/pi.git"]) {
    assert.doesNotMatch(fill(other).stdout, /SECRET/, other);
  }
  // A line break would let a token add a line of its own to what git reads.
  assert.throws(() => saveToken(folder, url, "me", "a\nprotocol=http"));
  assert.throws(() => saveToken(folder, url, "me", "with space"));
});

test("a key is given to SSH alone, for an SSH URL, with this computer's other keys left out; neither is used where it does not fit", () => {
  const folder = join(temporarySync("sync setup's folder "), "target");
  assert.deepEqual(signInFor("git@github.com:me/pi.git", folder).args, []);
  assert.equal(signInFor("git@github.com:me/pi.git", folder).env.GIT_SSH_COMMAND, process.env.GIT_SSH_COMMAND);
  mkdirSync(secretsIn(folder), { recursive: true });
  writeFileSync(join(secretsIn(folder), KEY), "key");
  writeFileSync(join(secretsIn(folder), URL_FILE), "git@github.com:me/pi.git");
  assert.equal(signInFor("git@github.com:me/pi.git", folder).env.GIT_SSH_COMMAND, `ssh -i '${join(secretsIn(folder), KEY).replace(/'/g, "'\\''")}' -o IdentitiesOnly=yes`);
  // Another way to the same repository (an SSH alias, port 443) signs in as in a terminal: the key is for its URL alone.
  for (const other of ["gh-work:me/pi.git", "ssh://git@ssh.github.com:443/me/pi.git"]) assert.equal(signInFor(other, folder).env.GIT_SSH_COMMAND, process.env.GIT_SSH_COMMAND, other);
  assert.equal(signInFor("git@github.com:me/pi.git", folder, false).env.GIT_SSH_COMMAND, process.env.GIT_SSH_COMMAND, "a check as from a terminal");
  assert.equal(signInFor("https://github.com/me/pi.git", folder).env.GIT_SSH_COMMAND, process.env.GIT_SSH_COMMAND);
  assert.deepEqual(signInFor("https://github.com/me/pi.git", folder).args, [], "no token: git signs in as in a terminal");
});

test("a sign-in that was not accepted puts back what the location had", () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  saveToken(folder, "https://github.com/me/pi.git", "x-access-token", "old");
  const restore = keepSignIn(folder);
  saveToken(folder, "https://github.com/me/pi.git", "x-access-token", "new");
  writeFileSync(join(secretsIn(folder), KEY), "new key");
  writeFileSync(join(secretsIn(folder), URL_FILE), "git@github.com:me/pi.git");
  restore();
  assert.match(readFileSync(join(secretsIn(folder), TOKEN), "utf8"), /password=old/);
  assert.equal(readFileSync(join(secretsIn(folder), URL_FILE), "utf8"), "https://github.com/me/pi.git");
  assert.equal(existsSync(join(secretsIn(folder), KEY)), false);
  forgetSignIn(folder);
  assert.equal(existsSync(secretsIn(folder)), false, "a location that signs in as from a terminal keeps nothing");
});

test("GitHub's pages are filled in for the repository: a token that can write its files, a key for it alone", () => {
  const repository = readRepository("your-name/pi-settings");
  const page = new URL(tokenPage(repository));
  assert.equal(`${page.origin}${page.pathname}`, "https://github.com/settings/personal-access-tokens/new");
  assert.equal(page.searchParams.get("target_name"), "your-name");
  assert.equal(page.searchParams.get("contents"), "write");
  assert.equal(keyPage(repository), "https://github.com/your-name/pi-settings/settings/keys/new");
  assert.equal(tokenPage(readRepository("git@gitlab.com:team/pi.git")), undefined);
});

test("the network shares are read from a Mac's and Linux's mount tables, and a path is on the share that holds it", () => {
  const mac = [
    "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
    "//sam@nas.local/Pi%20files on /Volumes/Pi files (smbfs, nodev, nosuid, mounted by sam)",
    "nas:/export on /Volumes/export (nfs, asynchronous)",
    "map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)",
    "not a line",
  ].join("\n");
  assert.deepEqual(readMounts(mac, "darwin"), [
    { source: "//sam@nas.local/Pi files", point: "/Volumes/Pi files", type: "smbfs" },
    { source: "nas:/export", point: "/Volumes/export", type: "nfs" },
  ]);
  const linux = "proc /proc proc rw 0 0\nnas:/srv /mnt/pi\\040files nfs4 rw,relatime 0 0\n//nas/share /mnt/share cifs rw 0 0\n";
  const shares = readMounts(linux, "linux");
  assert.deepEqual(shares.map((one) => one.point), ["/mnt/pi files", "/mnt/share"]);
  assert.equal(mountOf("/mnt/pi files/sync", shares)?.source, "nas:/srv");
  assert.equal(mountOf("/mnt/pi", shares), undefined);
  assert.equal(mountOf("/mnt/share", shares)?.type, "cifs");
});

test("an item runs as code by where it is and what it syncs, decided on this computer", () => {
  assert.equal(runsAsCode({ path: "extensions", kind: "folder" }), true);
  assert.equal(runsAsCode({ path: "extensions/mine", kind: "folder" }), true);
  assert.equal(runsAsCode({ path: "tools", kind: "folder", include: ["*.ts"] }), true);
  assert.equal(runsAsCode({ path: "hooks/start.sh", kind: "file" }), true);
  assert.equal(runsAsCode({ path: "settings.json", kind: "file" }), false);
  assert.equal(runsAsCode({ path: "agents", kind: "folder", include: ["**/*.md"] }), false);
});

test("an item that holds the rules of Permissions, or is one of them, is known by where it is, in any letter case", () => {
  for (const path of ["pi-lot-pack/permissions", "pi-lot-pack", "pi-lot-pack/permissions/state/user.json", "Pi-Lot-Pack/Permissions/state"]) assert.equal(setsPermissions({ path }), true, path);
  for (const path of ["pi-lot-pack/toolsets.json", "pi-lot-pack/permissions-notes.md", "settings.json", "~/pi-lot-pack/permissions"]) assert.equal(setsPermissions({ path }), false, path);
});

test("a location has one sign-in: a token replaces a key, and a key replaces a token", () => {
  const folder = join(temporarySync("sync-setup-"), "target");
  mkdirSync(secretsIn(folder), { recursive: true });
  writeFileSync(join(secretsIn(folder), KEY), "key");
  writeFileSync(join(secretsIn(folder), `${KEY}.pub`), "pub");
  saveToken(folder, "https://github.com/me/pi.git", "x-access-token", "t");
  assert.deepEqual(readdirSync(secretsIn(folder)).sort(), [TOKEN, URL_FILE].sort());
});

test("a key for a location is made new each time, for its URL, and the token goes", { skip: spawnSync("ssh-keygen", ["-?"]).error !== undefined }, async () => {
  const folder = join(temporarySync("sync setup's key "), "target");
  saveToken(folder, "https://github.com/me/pi.git", "x-access-token", "t");
  const first = await newKey(folder, "git@github.com:me/pi.git", "pi");
  const second = await newKey(folder, "git@github.com:me/pi.git", "pi");
  assert.match(first, /^ssh-ed25519 /);
  assert.notEqual(first, second, "Sign in again gives a new key, not the one that may have been removed or seen");
  assert.equal(statSync(join(secretsIn(folder), KEY)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(secretsIn(folder)).sort(), [KEY, `${KEY}.pub`, URL_FILE].sort());
  assert.equal(readFileSync(join(secretsIn(folder), URL_FILE), "utf8"), "git@github.com:me/pi.git");
});

test("a server with a port: SSH ways use its name alone, and a branch name Git would refuse is not taken from a link", () => {
  const repository = readRepository("https://git.internal:8443/team/pi.git");
  assert.equal(repository.host, "git.internal");
  assert.equal(repository.url, "https://git.internal:8443/team/pi.git");
  assert.deepEqual(waysTo(repository, ["internal"]), ["https://git.internal:8443/team/pi.git", "git@git.internal:team/pi.git", "internal:team/pi.git"]);
  assert.equal(readRepository("https://github.com/me/pi/tree/bad..name").branch, undefined);
});

test("a folder item runs as code when its lists let a code file in: with no include list, or one that matches everything", () => {
  assert.equal(runsAsCode({ path: "skills", kind: "folder" }), true);
  assert.equal(runsAsCode({ path: "tools", kind: "folder", include: ["**/*"] }), true);
  assert.equal(runsAsCode({ path: "prompts", kind: "folder", include: ["*.md"] }), false);
  assert.equal(runsAsCode({ path: "notes", kind: "folder", exclude: ["**/*.ts", "**/*.js", "**/*.mjs", "**/*.cjs", "**/*.sh", "**/*.py", "*.ts", "*.js", "*.mjs", "*.cjs", "*.sh", "*.py"] }), false);
});

test("a Mac mount point with a parenthesis in its name is read whole", () => {
  assert.deepEqual(readMounts("//nas/share on /Volumes/Pi (work) files (smbfs, nodev, nosuid, mounted by sam)", "darwin"), [{ source: "//nas/share", point: "/Volumes/Pi (work) files", type: "smbfs" }]);
});

test("an SSH address of a server with a name has an HTTPS form for a token; an alias of this computer has none", () => {
  assert.equal(httpsUrlOf(readRepository("git@gitlab.com:team/pi.git")), "https://gitlab.com/team/pi.git");
  assert.equal(httpsUrlOf(readRepository("git@github.com:me/pi.git")), "https://github.com/me/pi.git");
  assert.equal(httpsUrlOf(readRepository("work-gh:team/pi.git")), undefined);
  assert.equal(httpsUrlOf(readRepository("ssh://git@nas.local:2222/srv/pi.git")), undefined, "a port of SSH says nothing about HTTPS");
});

test("a typed path is on a drive or share connected by name, and a connected one is told from a folder of this disk", async () => {
  assert.equal(volumeOf("/Volumes/nas/Pi settings", "darwin"), "/Volumes/nas");
  assert.equal(volumeOf("/Users/me/Pi", "darwin"), undefined);
  assert.equal(volumeOf("/media/me/usb/pi", "linux"), "/media/me/usb");
  assert.equal(volumeOf("/run/media/me/usb/pi", "linux"), "/run/media/me/usb");
  assert.equal(volumeOf("/mnt/data/pi", "linux"), undefined);
  // Something is mounted at /dev on a Mac and at /proc on Linux: the check sees it, as it sees a share.
  if (process.platform === "darwin" || process.platform === "linux") assert.equal(await mounted(process.platform === "darwin" ? "/dev" : "/proc"), true);
  assert.equal(await mounted(temporarySync("sync-setup-")), false);
});

test("a volume folder that links to this computer's disk is connected; an empty or missing one is not", async () => {
  const root = temporarySync("sync-setup-");
  mkdirSync(join(root, "empty"));
  symlinkSync("/", join(root, "Macintosh HD"));
  assert.equal(await unconnected(join(root, "Macintosh HD")), false, "as a Mac's /Volumes/Macintosh HD");
  assert.equal(await unconnected(join(root, "empty")), true);
  assert.equal(await unconnected(join(root, "missing")), true);
});

test("a folder location is saved with where it is checked to be connected, and whether it is on a network share", () => {
  const share = { source: "//sam@nas/pi", point: "/Volumes/pi", type: "smbfs" };
  assert.deepEqual(folderOptions("/Volumes/pi/sync", share, "/Volumes/pi"), { folder: "/Volumes/pi/sync", mount: "/Volumes/pi", share: true });
  assert.deepEqual(folderOptions("/Volumes/usb/sync", undefined, "/Volumes/usb"), { folder: "/Volumes/usb/sync", mount: "/Volumes/usb" }, "a drive: checked, not a share");
  assert.deepEqual(folderOptions("/Users/me/sync", undefined, undefined), { folder: "/Users/me/sync" });
  // A share mounted below a drive's folder: the share is checked.
  assert.deepEqual(folderOptions("/Volumes/usb/nas/sync", { ...share, point: "/Volumes/usb/nas" }, "/Volumes/usb"), { folder: "/Volumes/usb/nas/sync", mount: "/Volumes/usb/nas", share: true });
});
