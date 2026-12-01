// What must hold for export and import , checked over generated
// sets of rules and over the ways a directory can be written, not over one worked example.
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import test from "node:test";

import { BUILTINS, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { layoutOf, readSettings, writeSettings } from "./support/settings.mjs";

const random = (seed) => () => { let t = (seed += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const fetcher = { name: "fetcher", description: "fetch", parameters: { type: "object", properties: { path: { type: "string" } } }, sourceInfo: { source: "npm:a" } };

/** A machine with the places a rule can name: a plain directory, one under home, one behind a link, one that does not exist yet. */
async function world() {
  const box = await machine();
  await mkdir(join(box.home, "notes"));
  await mkdir(join(box.root, "work", "linked"));
  await symlink(join(box.root, "work", "linked"), join(box.root, "work", "link"));
  // The last is a directory inside the first: what holds for it depends on both.
  await mkdir(join(box.outside, "sub"));
  const places = [box.outside, join(box.home, "notes"), join(box.root, "work", "link"), join(box.root, "work", "later", "deep"), join(box.outside, "sub")];
  return { box, places };
}

/** Where a path really is, following links as far as the path exists. Written apart from the extension's own. */
function real(path) {
  let rest = "";
  for (let at = path; ; rest = `/${basename(at)}${rest}`, at = dirname(at)) {
    if (existsSync(at)) return (realpathSync(at).replace(/\/$/, "") + rest) || "/";
    if (dirname(at) === at) return path;
  }
}

function someRules(next, places, schema) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const maybe = (list) => list.filter(() => next() < 0.5);
  // You Shall Pass where blocking off was drawn before, so that the seeds keep their other draws.
  const level = pick(["strict", "balanced", "relaxed"]);
  return {
    level: next() < 0.2 ? "pass" : level,
    directories: maybe(places).map((path) => ({ path, access: pick(["read-only", "read-and-change", "blocked"]) })),
    commands: [...maybe([["npm", "test"], ["make"], ["git", "push"]]).map((prefix) => ({ prefix, decision: pick(["allow", "ask", "deny"]) })), ...(next() < 0.3 ? [{ exact: "ls -la /", decision: pick(["allow", "deny"]) }] : [])],
    tools: next() < 0.6 ? [{ tool: "fetcher", decision: pick(["allow", "ask", "deny"]), ...pick([{}, { pathFields: [] }, { pathFields: ["path"] }, { pathFields: ["path"], readFields: ["path"] }]), ...pick([{}, { source: "npm:a", schema }, { source: "npm:b", schema }, { source: "npm:a", schema: "ffffffff" }]) }] : [],
    secrets: maybe(["**/*.key"]), exceptions: maybe(["**/pub.key"]),
  };
}

const asFile = (rules) => JSON.stringify({ kind: "pi-permissions", version: 1, level: rules.level, rules: { directories: rules.directories, commands: rules.commands, tools: rules.tools, secrets: rules.secrets, exceptions: rules.exceptions } });

async function hold(pi, rules) {
  const { apply } = pi.permissions.rules;
  for (const rule of rules.directories) await apply({ kind: "add", scope: "global", rule: { type: "directory", ...rule } });
  for (const rule of rules.commands) await apply({ kind: "add", scope: "global", rule: { type: "command", ...rule } });
  for (const rule of rules.tools) await apply({ kind: "add", scope: "global", rule: { type: "tool", ...rule } });
  for (const pattern of rules.secrets) await apply({ kind: "add", scope: "global", rule: { type: "secret", pattern } });
  for (const pattern of rules.exceptions) await apply({ kind: "add", scope: "global", rule: { type: "exception", pattern } });
  await apply({ kind: "level", level: rules.level });
}

/** The saved decisions in one spelling, as text, sorted. */
const saved = (pi, home) => pi.permissions.rules.current().entries.filter((entry) => entry.scope === "global")
  .map((entry) => JSON.stringify(entry.rule.type === "directory" ? { ...entry.rule, path: real(entry.rule.path.replace(/^~(?=\/|$)/, home)) } : entry.rule)).sort();
const wanted = (rules) => [
  ...rules.directories.map((rule) => ({ type: "directory", path: real(rule.path), access: rule.access })), ...rules.commands.map((rule) => ({ type: "command", ...rule })),
  ...rules.tools.map((rule) => ({ type: "tool", ...rule })), ...rules.secrets.map((pattern) => ({ type: "secret", pattern })), ...rules.exceptions.map((pattern) => ({ type: "exception", pattern })),
].map((rule) => JSON.stringify(rule)).sort();

/** What Pi may do, as far as a fixed set of calls shows: 2 runs, 1 is asked about, 0 is refused. */
async function reach(pi, box, places) {
  const calls = [
    ...places.flatMap((place) => [["bash", { command: `cat ${place}/f.txt` }], ["bash", { command: `touch ${place}/f.txt` }]]),
    ...["npm test", "make", "git push", "ls -la /", "zzz"].map((command) => ["bash", { command }]),
    ["fetcher", { path: "README.md" }], ["fetcher", { path: join(box.outside, "a.txt") }], ["read", { path: "x.key" }], ["read", { path: "pub.key" }],
  ];
  const result = [];
  pi.ui.answer = () => undefined;
  for (const call of calls) {
    const before = pi.ui.selects.length;
    const outcome = await pi.call(...call);
    result.push([JSON.stringify(call), outcome === undefined ? 2 : pi.ui.selects.length > before ? 1 : 0]);
  }
  return result;
}

for (let seed = 1; seed <= 40; seed++) {
  test(`generated rules ${seed}: exported and imported again nothing changes (11); another file leaves the saved decisions as it says (12), and nothing gets looser unasked (13)`, async () => {
    const next = random(seed);
    const { box, places } = await world();
    // Sometimes more is saved already; an import takes it away like any other saved rule.
    const already = next() < 0.5 ? [{ path: places[0], access: next() < 0.5 ? "read-only" : "read-and-change" }] : [];
    writeSettings(box.runtimeDir, { rules: { directories: [{ path: box.project, access: "read-and-change" }, ...already] } });
    const pi = await startPi(box, { tools: [...BUILTINS, fetcher] });
    const schema = pi.permissions.catalog.identify("fetcher").schema;
    const have = someRules(next, places, schema);
    await hold(pi, have);

    // 11: out and in again.
    const file = join(box.root, "rules.json");
    await pi.command(`export ${file}`);
    const before = saved(pi, box.home);
    pi.ui.agree = false;
    assert.match(await pi.command(`import ${file}`), /Nothing changed\. Your rules already match/, "the same rules again");
    assert.equal(pi.ui.confirms.length, 0, "nothing to ask");
    assert.deepEqual(saved(pi, box.home), before);

    // 12, 13: another set of rules.
    const want = someRules(next, places, schema);
    await writeFile(file, asFile(want));
    const could = await reach(pi, box, places);
    pi.ui.agree = true;
    const said = await pi.command(`import ${file}`);
    const asked = pi.ui.confirms.length > 0;
    const now = saved(pi, box.home);
    assert.deepEqual(now.filter((rule) => !wanted(want).includes(rule)), [], `nothing is saved that the file does not want\n${said}`);
    assert.deepEqual(wanted(want).filter((rule) => !now.includes(rule)), [], `everything the file wants is saved\n${said}`);
    assert.equal(pi.permissions.rules.current().savedLevel, want.level);
    const can = await reach(pi, box, places);
    const looser = can.filter(([call, now], index) => now > could[index][1]).map(([call]) => call);
    if (!asked) assert.deepEqual(looser, [], "nothing was asked, so nothing may have become looser");
    // 13: each call that Pi may now make more freely has a line in what was asked that accounts for it.
    const list = pi.ui.confirms.map((confirm) => confirm.message).join("\n");
    // A line about the level accounts only for what the level decides: a call no rule decides, going from
    // refused to asked about, or a command without a rule going on to run. It does not account for a directory or a protected file.
    const unblocked = "Pi runs everything without asking, except what your rules deny";
    for (const call of looser) {
      const [tool, input] = JSON.parse(call);
      const index = can.findIndex(([other]) => other === call);
      const byLevel = could[index][1] === 0 && can[index][1] === 1 ? ["Pi asks, instead of denying"] : tool === "bash" && !places.some((place) => input.command.includes(place)) ? ["simple commands that no rule allows run without asking"] : [];
      // A call into a directory is accounted for by a line about that directory or one that holds it, and by a line that
      // says as much as happened: that it is no longer blocked, that Pi may read it, that Pi can change files there.
      const place = tool === "bash" ? places.filter((item) => input.command.startsWith("cat ") || input.command.startsWith("touch ") ? input.command.includes(`${item}/f.txt`) : false)[0] : undefined;
      if (place) {
        const holding = [...new Set(places.map(real).filter((other) => real(place) === other || real(place).startsWith(`${other}/`)))];
        // In You Shall Pass a folder no longer blocked is one where everything runs.
        const lines = holding.flatMap((directory) => (can[index][1] < 2 || want.level === "pass" ? [`${directory} is no longer blocked`]
          : input.command.startsWith("touch ") ? [`Pi can read ${directory} and change files there`] : [`Pi can read ${directory}\n`, `Pi can read ${directory} and change files there`]));
        // From refused to asked about may also be the level: strict refuses what it would have to ask about.
        assert.ok([...lines, ...(can[index][1] === 1 ? byLevel : []), unblocked].some((line) => `${list}\n`.includes(line)), `what was asked accounts for ${call} (${could[index][1]} -> ${can[index][1]}):\n${list}`);
        continue;
      }
      const subjects = tool === "bash" ? [`\`${input.command}\``, input.command, ...byLevel, unblocked]
        : tool === "fetcher" ? ["fetcher", real(box.outside), ...byLevel, unblocked] : ["*.key", "pub.key", ...byLevel, unblocked];
      assert.ok(subjects.some((subject) => list.includes(subject)), `what was asked accounts for ${call}:\n${list}`);
    }
    // And once more: it is what the file says now.
    const confirms = pi.ui.confirms.length;
    assert.match(await pi.command(`import ${file}`), /Nothing changed\. Your rules already match/);
    assert.equal(pi.ui.confirms.length, confirms);
  });
}

test("a directory, however it is written, is one directory: trusted, taken away by an import, brought by an import (11, 15)", async () => {
  for (const spell of [(real) => real, (real, box) => join(box.root, "work", "link"), (real, box) => `${box.root}/work/../work/linked`, (real, box) => join(box.root, "work", "link", "..", "linked")]) {
    const { box } = await world();
    writeSettings(box.runtimeDir, { rules: { directories: [{ path: box.project, access: "read-and-change" }] } });
    const pi = await startPi(box);
    const directory = join(box.root, "work", "linked");
    const written = spell(directory, box);
    const touch = async () => { pi.ui.answer = () => undefined; const before = pi.ui.selects.length; const outcome = await pi.bash(`touch ${directory}/f.txt`); return outcome === undefined ? "runs" : pi.ui.selects.length > before ? "asks" : "refused"; };
    const file = join(box.root, "rules.json");
    const empty = { kind: "pi-permissions", version: 1, level: "balanced", rules: { directories: [], commands: [], tools: [] } };
    await pi.command(`trust ${written}`);
    assert.equal(await touch(), "runs", written);
    await writeFile(file, JSON.stringify(empty));
    await pi.command(`import ${file}`);
    assert.equal(await touch(), "asks", `taken away, written as ${written}`);
    await writeFile(file, JSON.stringify({ ...empty, rules: { ...empty.rules, directories: [{ path: written, access: "read-and-change" }] } }));
    pi.ui.agree = true;
    await pi.command(`import ${file}`);
    assert.equal(await touch(), "runs", `brought, written as ${written}`);
    assert.deepEqual(pi.permissions.rules.current().entries.filter((entry) => entry.scope === "global").map((entry) => entry.rule.path), [directory], "kept as the directory it is");
    assert.match(await pi.command(`import ${file}`), /Nothing changed\. Your rules already match/);
  }
});

test("a directory that was moved after it was trusted, with a link left in its place, is taken away by an import all the same (15)", async () => {
  const { box } = await world();
  writeSettings(box.runtimeDir, { rules: { directories: [{ path: box.project, access: "read-and-change" }] } });
  const pi = await startPi(box);
  const notes = join(box.home, "notes");
  await pi.command(`trust ${notes}`);
  const file = join(box.root, "rules.json");
  await pi.command(`export ${file}`);
  await rename(notes, join(box.outside, "notes"));
  await symlink(join(box.outside, "notes"), notes);
  pi.ui.answer = () => undefined;
  assert.equal(await pi.bash(`touch ${box.outside}/notes/x`), undefined, "the rule follows the link");
  const without = JSON.parse(await readFile(file, "utf8"));
  without.rules.directories = [];
  await writeFile(file, JSON.stringify(without));
  await pi.command(`import ${file}`);
  assert.deepEqual(pi.permissions.rules.current().entries.filter((entry) => entry.scope === "global" && entry.rule.type === "directory"), []);
  assert.notEqual(await pi.bash(`touch ${box.outside}/notes/x`), undefined, "and it is asked about again");
});

test("the level changes and something else gets looser in the same file: each has its own line (13)", async () => {
  const { box } = await world();
  writeSettings(box.runtimeDir, { level: "strict", rules: { directories: [{ path: box.project, access: "read-and-change" }] } });
  const pi = await startPi(box, { tools: [...BUILTINS, fetcher] });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "**/*.key" } });
  const file = join(box.root, "rules.json");
  const lines = async (level, rules) => {
    await writeFile(file, JSON.stringify({ kind: "pi-permissions", version: 1, level, rules: { directories: [], commands: [], tools: [], secrets: ["**/*.key"], ...rules } }));
    pi.ui.agree = false;
    await pi.command(`import ${file}`);
    return pi.ui.confirms.at(-1).message.split("\n").filter((line) => line.startsWith("  - ")).map((line) => line.slice(4));
  };
  const asking = "Pi asks, instead of denying, about commands and extension tools that no rule allows";
  const running = "simple commands that no rule allows run without asking";
  assert.deepEqual(await lines("balanced", {}), [asking], "leaving strict says what it means for commands and for tools");
  assert.deepEqual(await lines("relaxed", {}), [asking, running], "from strict to relaxed is both steps");
  assert.deepEqual(await lines("balanced", { directories: [{ path: box.outside, access: "read-and-change" }], secrets: [] }), [`Pi can read ${box.outside} and change files there`, "Pi can now open **/*.key", asking], "and each other loosening keeps its own line");
  assert.deepEqual(await lines("relaxed", { tools: [{ tool: "fetcher", decision: "allow" }] }), ["the tool fetcher runs without asking", asking, running]);
});

test("a directory inside a refused one: an import says what really changes for each, and asks about nothing that does not change", async () => {
  const { box } = await world();
  writeSettings(box.runtimeDir, { rules: { directories: [{ path: box.project, access: "read-and-change" }] } });
  const pi = await startPi(box);
  const parent = box.outside;
  const child = join(box.outside, "sub");
  const file = join(box.root, "rules.json");
  const importing = async (directories, agree) => {
    await writeFile(file, JSON.stringify({ kind: "pi-permissions", version: 1, level: "balanced", rules: { directories, commands: [], tools: [] } }));
    const asked = pi.ui.confirms.length;
    pi.ui.agree = agree;
    const said = await pi.command(`import ${file}`);
    return { said, lines: pi.ui.confirms.length > asked ? pi.ui.confirms.at(-1).message.split("\n").filter((line) => line.startsWith("  - ")).map((line) => line.slice(4)) : undefined };
  };
  const outcome = async (command) => { pi.ui.answer = () => undefined; const before = pi.ui.selects.length; const result = await pi.bash(command); return result === undefined ? "runs" : pi.ui.selects.length > before ? "asks" : "refused"; };

  // The parent is refused and the child may be changed: the refusal holds for the child too.
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: parent, access: "blocked" } });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: child, access: "read-and-change" } });
  assert.equal(await outcome(`touch ${child}/a.txt`), "refused");
  // The file makes the parent read only and keeps the child: the child's own rule did not change, what holds for it did.
  const first = await importing([{ path: parent, access: "read-only" }, { path: child, access: "read-and-change" }], true);
  assert.deepEqual(first.lines, [`${parent} is no longer blocked`, `Pi can read ${parent}`, `${child} is no longer blocked`, `Pi can read ${child} and change files there`]);
  assert.equal(await outcome(`touch ${child}/a.txt`), "runs");
  assert.equal(await outcome(`touch ${parent}/a.txt`), "asks");

  // The other way: the parent stays refused, and the file brings a rule for the child. Nothing changes for either, so nothing is asked.
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: parent, access: "blocked" } });
  await pi.permissions.rules.apply({ kind: "remove", scope: "global", rule: { type: "directory", path: child, access: "read-and-change" } });
  const second = await importing([{ path: parent, access: "blocked" }, { path: child, access: "read-only" }], false);
  assert.equal(second.lines, undefined, `nothing to agree to: ${second.said}`);
  assert.match(second.said, /Imported/);
  assert.equal(await outcome(`cat ${child}/a.txt`), "refused");
  // Taking the refusal of the parent away then frees the child as its rule says, and that is said.
  const third = await importing([{ path: child, access: "read-only" }], true);
  assert.deepEqual(third.lines, [`${parent} is no longer blocked`, `${child} is no longer blocked`, `Pi can read ${child}`]);
  assert.equal(await outcome(`cat ${child}/a.txt`), "runs");

  // P2: trusting a directory inside a refused one says that it is still refused.
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: parent, access: "blocked" } });
  const trusted = await pi.command(`trust ${join(parent, "other")}`);
  assert.match(trusted, new RegExp(`Pi still cannot work there because it is inside ${parent}, which is blocked`));
  assert.doesNotMatch(trusted, /may now/);
  assert.match(trusted, /remove .* in \/permissions → Folders Pi can work in/);
  // Refused and trusted again: the refusal is replaced, and that is what the line says.
  const again = await world();
  writeSettings(again.box.runtimeDir, { rules: { directories: [{ path: again.box.project, access: "read-and-change" }] } });
  const last = await startPi(again.box);
  await last.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: again.box.outside, access: "blocked" } });
  assert.match(await last.command(`trust ${again.box.outside}`), /can now read and change/);
  assert.equal(await last.bash(`cat ${again.box.outside}/a.txt`), undefined);
});

/** A file of rules: a folder, a command and a level, saved together. */
const fileOf = (box, level = "strict") => JSON.stringify({ kind: "pi-permissions", version: 1, level, rules: {
  directories: [{ path: box.outside, access: "read-only" }], commands: [{ prefix: ["npm", "test"], decision: "allow" }], tools: [] } });
const backups = async (box) => (await readdir(box.folder)).filter((name) => name.includes(".before-import-")).length;

test("an import that cannot be saved leaves the saved settings as they were: neither its level nor any of its rules (one save)", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["ls"], decision: "allow" } });
  const saved = await readFile(box.settings, "utf8");
  const file = join(box.root, "rules.json");
  await writeFile(file, fileOf(box, "strict"));
  pi.ui.answer = () => "Yes";
  // Nothing can be written beside the saved settings.
  const { state } = layoutOf(box.runtimeDir);
  await chmod(state, 0o555);
  try {
    const said = await pi.command(`import ${file} --yes`);
    assert.match(said, /not saved|could not be saved|this session/i, said);
  } finally { await chmod(state, 0o755); }
  assert.equal(await readFile(box.settings, "utf8"), saved, "nothing of the import in the file");
  assert.equal(await backups(box), 1, "and the copy is there");
});

test("rules that changed in another window while an import waited to be confirmed: nothing is imported, and it says so", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  const other = await startPi(box);
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "deny" } });
  const file = join(box.root, "rules.json");
  await writeFile(file, fileOf(box));
  let confirmed = 0;
  const confirm = pi.ui.confirm;
  pi.ui.confirm = async (...args) => {
    confirmed++;
    // What the question listed is no longer what is there.
    other.permissions.rules.checkStale(true);
    await other.permissions.rules.apply({ kind: "remove", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "deny" } });
    await other.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "ask" } });
    return confirm ? (await confirm(...args), true) : true;
  };
  const said = await pi.command(`import ${file}`);
  assert.equal(confirmed, 1);
  assert.match(said, /was not imported/, said);
  assert.match(said, /another Pi window/, said);
  const saved = readSettings(box.runtimeDir);
  assert.equal(saved.level, "balanced", "the level stays too");
  assert.ok(saved.rules.commands.some((rule) => rule.decision === "ask"), "the other window's choice stands");
  assert.ok(!saved.rules.directories.some((rule) => rule.path === box.outside), "and none of the file's rules came in");
});
