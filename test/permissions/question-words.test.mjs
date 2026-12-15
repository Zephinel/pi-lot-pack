// What a question and the pages say, as seen in real Pi at 80 x 24 with a local scripted model.
// Ids are the review's (U1 to U31); U1, U15, U16, U18, U22, U25, U27 and U28 are checked where their journeys are.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { roomOf } from "../../extensions/shared/frame.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";

try { initTheme(); } catch { /* already */ }
const plain = { fg: (_color, text) => text, bold: (text) => text };
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const bash = (command, level = "balanced") => evaluate({ tool: "bash", input: { command } }, rulesFor(level), fakeEnvironment(), { builtin: true });

/** The questions asked, as the gate hands them to the person at the keyboard; each answered with `choice`. */
async function asking(box, choice = "once", options = {}) {
  const asked = [];
  const pi = await startPi(box, { ...options, responders: [async (request) => { asked.push(request); return { choice: typeof choice === "function" ? choice(request) : choice, by: "user" }; }] });
  return { pi, asked };
}

/** A question drawn on a screen of `rows` lines and `width` columns, with the colors named. */
async function drawn(request, { rows = 24, width = 80, colors = false } = {}) {
  const { showPrompt } = await import("../../extensions/shared/prompt-view.ts");
  let component;
  const theme = colors ? { fg: (color, text) => `<${color}>${text}</${color}>`, bold: (text) => text } : plain;
  const ui = { custom: (factory) => new Promise((resolve) => { component = factory({ requestRender() {}, terminal: { rows } }, theme, {}, resolve); }) };
  void showPrompt(ui, request);
  return component.render(width).map(strip);
}
const question = (extra = {}) => ({ id: "1", category: "command", reason: "no-command-rule", tool: "bash", title: "Pi wants to run a command", why: "No rule covers this command yet.", summary: "npm test", cwd: "/w", place: "~/w", facts: { tool: "bash", paths: [], commands: [], network: false }, options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }], delegable: false, ...extra });

const roundOf = (...looks) => ({ looks: () => looks, watch: () => () => undefined });
test("a long command leaves room for the rest of the question on a 24-line screen, and says where it is", async () => {
  const command = ["set -e", ...Array.from({ length: 18 }, (_, i) => `echo "step ${i + 1}"`), "npm run build"].join("\n");
  const lines = await drawn(question({ summary: command, whole: command, remember: ["the command `npm run`", "the command `make`"] }));
  assert.ok(lines.length <= roomOf({ terminal: { rows: 24 } }), `${lines.length} lines on a 24-line screen with room for ${roomOf({ terminal: { rows: 24 } })}`);
  assert.ok(lines.some((line) => line.includes("Pi wants to run a command")), "the title stays");
  assert.ok(lines.some((line) => /Lines 1–\d+ of \d+/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => line.includes("scroll")), "and the way to read the rest");
});

test("a command asked about only for the settings it starts with names them, and says why", async () => {
  const { why } = await import("../../extensions/permissions/copy.ts");
  const loads = bash("CI=1 NODE_OPTIONS=--max-old-space-size=4096 npm test");
  assert.equal(why(loads.reason, loads.facts), "It sets NODE_OPTIONS, which can change what programs load or run.");
  const unknown = bash("FOO=1 make");
  assert.equal(why(unknown.reason, unknown.facts), "It sets FOO. This variable is not on your allowed list yet.");
  // A line not followed for another reason keeps that reason.
  const other = bash("eval x; FOO=1 make");
  assert.equal(why(other.reason, other.facts), "The command is too complex to tell what it does.");
});

test("a blocked call's reason speaks of the user as the user, never as you, since Pi shows it in the chat too", async () => {
  const box = await machine();
  await trusting(box);
  const { pi } = await asking(box, "deny");
  const result = await pi.bash("npm test");
  assert.equal(result.reason.startsWith("This call was blocked. No rule covers this command. The user said no."), true, result.reason);
  assert.doesNotMatch(result.reason, /\byou\b|\bYou\b/);
});

test("a script that starts with set -e is asked about for what it runs; its line in the log says how long it is and offers all of it", async () => {
  const box = await machine();
  await trusting(box);
  const { pi, asked } = await asking(box, "once");
  await pi.bash("set -e\necho step\nnpm run build\nmake");
  assert.deepEqual(asked[0].remember, ["the command `npm run build`", "the command `make`"], "set is not among what an answer remembers");
  const [list, detail] = await pi.page("log", "set -e");
  assert.ok(list.options.some((line) => line.endsWith("set -e … (4 lines)")), list.options.join("\n"));
  assert.ok(detail.options.includes("Always allow all of this in this project"), detail.options.join("\n"));
  await pi.page("log", "set -e", "Always allow all of this");
  const kept = pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "command").map((entry) => entry.rule.prefix.join(" "));
  assert.deepEqual(kept.sort(), ["make", "npm run build"]);
});

test("a tool allowed for this session only says so on the tools page and on the main page", async () => {
  const box = await machine();
  await trusting(box);
  const tools = [...(await import("./support/fake-pi.mjs")).BUILTINS, { name: "todo", description: "Manage a task list. Use it for multi-step work.", parameters: { type: "object", properties: { action: { type: "string" } } }, sourceInfo: { source: "npm:todo", path: "/x/todo/index.ts" } }];
  const { pi } = await asking(box, "session", { tools });
  await pi.call("todo", { action: "list" });
  const [main] = await pi.page("");
  assert.ok(main.options.includes("Tools from extensions: 1 tool · 0 set · 1 for this session"), main.options.join("\n"));
  const [list, page] = await pi.toolPage("todo");
  assert.ok(list.options.some((line) => /^todo +allow · this session only$/.test(line)), list.options.join("\n"));
  // U29: its page says what it is and what applies now; the choices are worded as elsewhere.
  assert.equal(page.title, "todo\nManage a task list.\n\nNow: allow · this session only");
  assert.deepEqual(page.options.slice(0, 4), ["Not set", "Allow", "Ask", "Deny"]);
});

test("a file with passwords that Pi did not open can be let in from its line in the recent decisions", async () => {
  const box = await machine();
  await trusting(box);
  const { pi } = await asking(box);
  assert.equal((await pi.call("read", { path: ".env" })).block, true);
  pi.ui.agree = true;
  const [list, detail] = await pi.page("log", "read .env", "Let Pi open", "Yes");
  assert.ok(list.options.some((line) => /blocked {2}protected {2}read \.env$/.test(line)), list.options.join("\n"));
  assert.match(detail.title.split("\n")[0], /· blocked · Pi does not open files with passwords or keys unless you allow one$/);
  assert.ok(detail.options.includes("Let Pi open .env in this project anyway…"), detail.options.join("\n"));
  assert.equal(await pi.call("read", { path: ".env" }), undefined, "allowed after the user confirmed");
});

test("the folder beside a question keeps its end when it does not fit", async () => {
  const place = "~/Development/customer-platform/packages/payment-service/src/handlers";
  const lines = await drawn(question({ place }), { width: 60 });
  assert.ok(lines.some((line) => line.includes("…") && line.includes("src/handlers")), lines.join("\n"));
});

test("what an answer remembers is listed above fixed options; a startup file's question says what it is", async () => {
  const box = await machine();
  await trusting(box);
  const { pi, asked } = await asking(box, "deny");
  await pi.bash(`cat ${box.outside}/a.txt`);
  assert.equal(asked[0].options.find((option) => option.choice === "session").label, "Allow for this session", "fixed words, whatever the length of the path");
  assert.equal(asked[0].remember.length, 1, "what it covers is said above the options");
  await pi.call("edit", { path: join(box.home, ".zshrc") });
  const config = asked.at(-1);
  assert.equal(config.remember.length, 1);
  assert.equal(config.why, "Pi, git or your shell reads this file to decide what to run.");
  assert.ok(config.options.some((option) => option.label === "Allow changes to this file for this session"), config.options.map((option) => option.label).join("\n"));
});

test("outside the user's folders, the question says whether the call reads or changes there", async () => {
  const box = await machine();
  await trusting(box);
  const { pi, asked } = await asking(box, "deny");
  await pi.bash(`cat ${box.outside}/a.txt`);
  await pi.bash(`touch ${box.outside}/new.txt`);
  assert.deepEqual(asked.map((request) => request.why), ["It reads files outside the folders that you let Pi use.", "It changes files outside the folders that you let Pi use."]);
});

test("what allowing means beyond the usual stands apart, in the warning color, before the reason", async () => {
  const lines = await drawn(question({ title: "Pi wants to run a command outside the sandbox", warning: "Once allowed, it runs outside the sandbox, with your full access." }), { colors: true });
  const warning = lines.findIndex((line) => line.includes("<warning>Once allowed"));
  const reason = lines.findIndex((line) => line.includes("<muted>No rule covers"));
  assert.ok(warning !== -1 && reason > warning, lines.join("\n"));
});

test("a look that fails while watched says so once, in its view, which offers to try again", async () => {
  const { createInvestigations } = await import("../../extensions/permissions/investigate.ts");
  const box = await machine();
  const said = [];
  const investigations = createInvestigations({ file: join(box.root, "looks.json"), kept: () => false, onChange: (message) => { if (message) said.push(message); } });
  const registry = { getAvailable: () => [], stream: () => { throw new Error("offline"); }, streamSimple: () => { throw new Error("offline"); } };
  await mkdir(join(box.root, "tool"), { recursive: true });
  await writeFile(join(box.root, "tool", "index.ts"), "export default 1;\n");
  investigations.start({ tool: "frob", identity: { source: "x", schema: "s", params: [] }, description: "", parameters: {}, roots: [join(box.root, "tool")], model: { provider: "p", id: "m", api: "x" }, thinking: "off", registry });
  const transcript = investigations.transcript("frob");
  const stop = transcript.subscribe(() => undefined);
  await investigations.settled();
  stop();
  assert.equal(transcript.state, "failed");
  assert.match(transcript.ended, /^Could not read the code of frob( because [^()]+| \([^)]+\))\.$/);
  assert.doesNotMatch(transcript.ended, /\/permissions/, "no way back to where the user already is");
  assert.equal(said.length, 0, "nothing more is said: the view says it");
  const { showLook } = await import("../../extensions/permissions/pages/look-view.ts");
  let component;
  const left = showLook({ custom: (factory) => new Promise((resolve) => { component = factory({ requestRender() {}, terminal: { rows: 24 } }, plain, {}, resolve); }) }, roundOf(transcript));
  assert.ok(component.render(80).map(strip).some((line) => line.includes("try again")));
  component.handleInput("\r");
  assert.equal(await left, transcript.tool, "the look to try again");
});

test("the main page keeps its keys in view on a 24-line screen", async () => {
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const items = Array.from({ length: 10 }, (_, i) => `Row ${i}`);
  let component;
  void showList({ custom: (factory) => new Promise((resolve) => { component = factory({ requestRender() {}, terminal: { rows: 24 } }, plain, {}, resolve); }) }, "Permissions", items, [], { groups: items.map((_, i) => (i % 3 ? undefined : `Group ${i}`)), descriptions: items.map(() => "A line that says what the row is for, long enough to take two lines on a screen this narrow."), columns: items.map((item) => [item, "x"]) });
  const lines = component.render(60).map(strip);
  assert.ok(lines.length <= roomOf({ terminal: { rows: 24 } }), lines.join("\n"));
  assert.ok(lines.some((line) => line.includes("Row 9")), "every row in view");
  assert.ok(lines.some((line) => line.includes("back")), "and the keys");
});

test("from the third time a call is allowed one at a time, its question says how often", async () => {
  const box = await machine();
  await trusting(box);
  const { pi, asked } = await asking(box, "once");
  // One after another, as a model's calls come: the count read from the log may not have caught up (seen in real Pi).
  for (let i = 0; i < 4; i++) await pi.bash("npm test");
  assert.deepEqual(asked.map((request) => request.habit), [undefined, undefined, undefined, "You chose “Allow once” for `npm test` 3 times. “Always allow in this project” stops this question."]);
  const lines = await drawn(asked[3], { colors: true });
  assert.ok(lines.some((line) => line.includes("<dim>You chose “Allow once”")), lines.join("\n"));
});

test("a command that runs a script lets the user read the script's first lines with the question", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, "scripts"), { recursive: true });
  await writeFile(join(box.project, "scripts", "deploy.sh"), "#!/bin/sh\necho deploying\n");
  const { createAsker } = await import("../../extensions/permissions/asker.ts");
  let shown;
  const asker = createAsker(async () => ({ showPrompt: async (_ui, request) => { shown = request; return "once"; } }));
  const pi = await startPi(box, { mode: "tui", responders: [asker] });
  pi.ui.custom = () => undefined;
  await pi.bash("sh scripts/deploy.sh");
  assert.deepEqual(shown.readMore, ["The first lines of scripts/deploy.sh:", "  #!/bin/sh", "  echo deploying"]);
  const lines = await drawn(shown, { rows: 40 });
  assert.ok(lines.some((line) => line.includes("echo deploying")), "there to read, with the question");
});

test("a folder's page says what Pi may do there and where that holds", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-only" } });
  const shown = await pi.page("", "Folders", "work/outside");
  assert.equal(shown[2].title, `${box.outside}\nRead only · all projects`);
});

test("the help names every command the completion offers", async () => {
  const { HELP } = await import("../../extensions/permissions/copy.ts");
  const { completions } = await import("../../extensions/permissions/commands.ts");
  for (const item of completions("")) assert.match(HELP, new RegExp(`/permissions ${item.label.trim()}\\b`), item.label);
});

test("the class: a builtin that runs or defines code offers only the exact line, a rule by how it starts covers nothing, and the page says so", async () => {
  for (const command of ["trap 'npm test' EXIT", "alias ll='ls -l'", "setopt extendedglob; ls", "set -f; ls"]) {
    const decision = bash(command);
    assert.deepEqual([decision.kind, decision.suggestion], ["ask", { kind: "command-exact", text: command }], command);
  }
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  pi.ui.typed.push("trap");
  await pi.page("", "Rules for commands", "Add a rule");
  assert.match(pi.ui.notices.at(-1).message, /^trap can run other commands or change what they do, so you cannot add a general rule for it\./);
  assert.equal(pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "command").length, 0);
});

test("several lines: a long script's line in the log says how many lines it had, though the log keeps it cut short", async () => {
  const box = await machine();
  await trusting(box);
  const { pi } = await asking(box, "deny");
  await pi.bash(["set -e", ...Array.from({ length: 23 }, (_, i) => `echo "step ${i + 1}: preparing the build output"`), "npm run build"].join("\n"));
  const [list] = await pi.page("log");
  assert.ok(list.options.some((line) => line.endsWith("set -e … (25 lines)")), list.options.join("\n"));
});

test("npm run: a question offers to remember the script it runs, never every script of the project", async () => {
  for (const [command, prefix] of [["npm run build", ["npm", "run", "build"]], ["pnpm run test", ["pnpm", "run", "test"]], ["yarn run lint --fix", ["yarn", "run", "lint"]], ["bun run dev", ["bun", "run", "dev"]], ["npm test", ["npm", "test"]]]) {
    assert.deepEqual(bash(command).suggestion, { kind: "command", prefix }, command);
  }
});
