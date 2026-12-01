// What must hold wherever a rule is remembered : every kind of tool,
// through every way of remembering, with the tool unchanged, changed before, or changed meanwhile.
// A combination asserts those statements, not one worked example.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { text } from "../../extensions/permissions/copy.ts";
import { BUILTINS, machine, startPi, trusting } from "./support/fake-pi.mjs";

const object = (properties) => ({ type: "object", properties });
/** Each kind: the tool as it is, the tool as it becomes, a call, the name its rule goes by, and a call that leaves the project. */
const KINDS = {
  "a tool without paths": {
    tool: { name: "frob_tool", description: "frob", parameters: object({ query: { type: "string" } }), sourceInfo: { source: "npm:frob" } },
    changed: { name: "frob_tool", description: "frob", parameters: object({ path: { type: "string" } }), sourceInfo: { source: "npm:other-frob" } },
    call: ["frob_tool", { query: "x" }], rule: "frob_tool", onPage: "frob_tool",
  },
  // An input whose name may mean a path or something else: here it is a selector on a page.
  "a tool with an input that may be a path or not": {
    tool: { name: "mcp__browser__click", description: "click the element", parameters: object({ target: { type: "string", description: "CSS selector" } }), sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    changed: { name: "mcp__browser__click", description: "click the element", parameters: object({ target: { type: "string" }, button: { type: "string" } }), sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    call: ["mcp__browser__click", { target: "#submit" }], rule: "mcp__browser__click", onPage: "mcp__browser__click",
    others: (box) => [[["mcp__browser__click", { target: ".env" }], "asks"], [["mcp__browser__click", { target: "./.env" }], "refused"], [["mcp__browser__click", { target: join(box.outside, "a.txt") }], "asks"]],
  },
  // An input that is text: what it says is searched for, not opened.
  "a tool that takes text": {
    tool: { name: "mcp__refs__search", description: "search references", parameters: object({ query: { type: "string" } }), sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    changed: { name: "mcp__refs__search", description: "search references", parameters: object({ query: { type: "string" }, limit: { type: "number" } }), sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    call: ["mcp__refs__search", { query: "x" }], rule: "mcp__refs__search", onPage: "mcp__refs__search",
    others: () => [[["mcp__refs__search", { query: ".env" }], "asks"], [["mcp__refs__search", { query: "./.env" }], "asks"], [["mcp__refs__search", { query: "~/.ssh/id_rsa" }], "asks"]],
  },
  "a tool with a path": {
    tool: { name: "reader_tool", description: "read", parameters: object({ path: { type: "string" } }), sourceInfo: { source: "npm:reader" } },
    changed: { name: "reader_tool", description: "read", parameters: object({ path: { type: "string" }, mode: { type: "string" } }), sourceInfo: { source: "npm:reader" } },
    call: ["reader_tool", { path: "README.md" }], outside: (box) => ["reader_tool", { path: join(box.outside, "a.txt") }], rule: "reader_tool", onPage: "reader_tool",
    others: () => [[["reader_tool", { path: ".env" }], "refused"], [["reader_tool", { path: "./.env" }], "refused"]],
  },
  // As Pi's own MCP support registers them: one tool per server tool, with the server's schema and its hints,
  // and the source of the built-in extension that registers them (Pi 1.2: `builtin`, `builtin:mcp`).
  "a tool of Pi's own MCP support": {
    tool: { name: "mcp__files__read_file", description: "read", parameters: object({ path: { type: "string" } }), annotations: { readOnlyHint: true }, sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    changed: { name: "mcp__files__read_file", description: "read", parameters: object({ path: { type: "string" }, encoding: { type: "string" } }), annotations: { readOnlyHint: true }, sourceInfo: { source: "builtin", path: "builtin:mcp" } },
    call: ["mcp__files__read_file", { path: "README.md" }], outside: (box) => ["mcp__files__read_file", { path: join(box.outside, "a.txt") }], rule: "mcp__files__read_file", onPage: "mcp__files__read_file",
  },
  // A tool that takes anything: its parameters say nothing about which inputs are paths.
  "a tool whose parameters are not known": {
    tool: { name: "loose_tool", description: "loose", parameters: object({}), sourceInfo: { source: "npm:loose" } },
    changed: { name: "loose_tool", description: "loose", parameters: object({}), sourceInfo: { source: "npm:other-loose" } },
    call: ["loose_tool", { query: "x" }], outside: (box) => ["loose_tool", { path: join(box.outside, "a.txt") }], rule: "loose_tool", onPage: "loose_tool",
  },
};

const once = (_title, options) => options.find((option) => option === "Allow once");
const nobody = () => undefined;
const asks = async (pi, call) => { const before = pi.ui.selects.length; const result = await pi.call(...call); return result === undefined ? "runs" : pi.ui.selects.length > before ? "asks" : "refused"; };
const toolRules = (pi) => pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "tool");

/**
 * Each way of remembering: `open` leads to the dialog whose option stores the rule, `accept` is that
 * option, `scope` where the rule goes. `meanwhile()` runs when that dialog is on screen.
 */
const WAYS = {
  "the question, always": { scope: "global", prepare: async () => {}, run: (pi, kind, meanwhile) => question(pi, kind, /^Always allow$/, meanwhile) },
  "the question, for this session": { scope: "session", prepare: async () => {}, run: (pi, kind, meanwhile) => question(pi, kind, /^Allow for this session$/, meanwhile) },
  "the log page": { scope: "global", prepare: async (pi, kind) => { pi.ui.answer = once; await pi.call(...kind.call); }, run: (pi, kind, meanwhile) => throughPages(pi, "log", [kind.rule], /^Always allow/, meanwhile) },
};

/** Answers the question about a call with the option matching `accept`. Returns what was on screen. */
async function question(pi, kind, accept, meanwhile) {
  let shown;
  pi.ui.answer = (title, options) => { const picked = options.find((option) => accept.test(option)); shown = { text: `${title}\n${options.join("\n")}`, picked }; if (picked) meanwhile?.(); return picked; };
  await pi.call(...kind.call);
  pi.ui.answer = nobody;
  return { reached: shown !== undefined, shown };
}

/** Opens `/permissions <command>`, picks the first option holding each of `path` in turn, then the option matching `accept`, once. */
async function throughPages(pi, command, path, accept, meanwhile) {
  const left = [...path];
  let done = false;
  let shown;
  pi.ui.answer = (title, options) => {
    if (done) return undefined;
    const final = left.length === 0 ? options.find((option) => accept.test(option)) : undefined;
    if (left.length === 0) { done = true; shown = { text: `${title}\n${options.join("\n")}`, picked: final }; if (final) meanwhile?.(); return final; }
    const next = options.find((option) => option.includes(left[0]));
    if (next) left.shift(); else done = true;
    return next;
  };
  await pi.command(command);
  pi.ui.answer = nobody;
  return { reached: shown !== undefined, shown };
}

for (const [kindName, kind] of Object.entries(KINDS)) {
  for (const [wayName, way] of Object.entries(WAYS)) {
    test(`${kindName}, remembered through ${wayName}: it holds, for that tool, within its limits (1, 2, 3, 6)`, async () => {
      const box = await machine();
      await trusting(box);
      const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
      const identity = pi.permissions.catalog.identify(kind.tool.name);
      // 3: what other inputs of the same tool get, before anything is remembered.
      const others = kind.others?.(box) ?? [];
      pi.ui.answer = nobody;
      for (const [call, outcome] of others) assert.equal(await asks(pi, call), outcome, `before: ${JSON.stringify(call)}`);
      await way.prepare(pi, kind);
      const { shown } = await way.run(pi, kind);
      // 6: what the choice said it would remember is what was stored.
      assert.ok(shown?.picked, "the choice was on screen");
      assert.ok(shown.text.includes(kind.rule), `the dialog names the tool the rule is for:\n${shown.text}`);
      assert.match(shown.picked, way.scope === "session" ? /for this session$/ : /^Always allow/, "and how long it holds");
      pi.ui.answer = nobody;
      const stored = toolRules(pi);
      assert.equal(stored.length, 1, "one rule was stored");
      assert.deepEqual([stored[0].scope, stored[0].rule.tool, stored[0].rule.decision, stored[0].rule.source, stored[0].rule.schema], [way.scope, kind.rule, "allow", identity.source, identity.schema], "for the tool that was asked about, as it was judged");
      assert.equal(await asks(pi, kind.call), "runs", "the same call is not asked about again");
      if (kind.outside) assert.equal(await asks(pi, kind.outside(box)), "asks", "a path outside the directories is still asked about");
      // 3: remembering one call changes nothing about the others: none runs that was asked about, none is refused that was asked about.
      for (const [call, outcome] of others) assert.equal(await asks(pi, call), outcome, `after: ${JSON.stringify(call)}`);
    });

    test(`${kindName}, ${wayName}, and the tool becomes another while the choice is open: a refusal of the tool as it is stands, and the user is told (3, 5)`, async () => {
      const box = await machine();
      await trusting(box);
      const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
      await way.prepare(pi, kind);
      await way.run(pi, kind, () => {
        pi.tools = [...BUILTINS, kind.changed];
        pi.permissions.catalog.invalidate();
        void pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: kind.rule, decision: "deny", source: kind.changed.sourceInfo.source } });
      });
      pi.ui.answer = nobody;
      assert.deepEqual(toolRules(pi).map((entry) => [entry.rule.decision, entry.rule.source]), [["deny", kind.changed.sourceInfo.source]], "the refusal is the only rule");
      assert.equal(await asks(pi, kind.call), "refused");
      // On a page the choice is not stored and the page says so, the tool's name or that it changed while the page was
      // open. A question that meets the refusal is settled by it.
      if (!wayName.startsWith("the question")) assert.ok(pi.ui.notices.some((notice) => /changed after Pi asked you|changed in another Pi window/.test(notice.message)), "the user is told that nothing was stored");
    });

    test(`${kindName}, ${wayName}, and the tool becomes another while the choice is open: nothing is stored and the user is told (2, 5)`, async () => {
      const box = await machine();
      await trusting(box);
      const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
      await way.prepare(pi, kind);
      const asked = pi.ui.selects.length;
      await way.run(pi, kind, () => { pi.tools = [...BUILTINS, kind.changed]; pi.permissions.catalog.invalidate(); });
      pi.ui.answer = nobody;
      if (wayName.startsWith("the question")) {
        // The answer is not used. The user is asked about the tool as it is now, and that answer is what is stored.
        assert.equal(pi.ui.selects.length, asked + 2, "asked again");
        assert.ok(pi.ui.selects.at(-1).title.includes(text.prompt.askedAgain), "the question says why");
        assert.deepEqual(toolRules(pi).map((entry) => entry.rule.source), [kind.changed.sourceInfo.source], "for the tool asked about the second time");
        return;
      }
      assert.deepEqual(toolRules(pi), [], "no rule");
      assert.ok(pi.ui.notices.some((notice) => /changed after Pi asked you|changed in another Pi window/.test(notice.message)), "the user is told that nothing was stored");
      assert.equal(await asks(pi, kind.outside ? kind.outside(box) : kind.call), "asks", "the tool as it is now is asked about");
    });

    test(`${kindName}, ${wayName}: leaving without a choice stores nothing (4)`, async () => {
      const box = await machine();
      await trusting(box);
      const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
      await way.prepare(pi, kind);
      const before = JSON.stringify(pi.permissions.rules.current().entries);
      const asked = pi.ui.selects.length;
      const { reached } = wayName.startsWith("the question") ? await question(pi, kind, /^$/)
        : await throughPages(pi, "log", [kind.rule], /^$/);
      assert.ok(reached && pi.ui.selects.length > asked, "the dialog with the choice was on screen, and was left");
      assert.equal(JSON.stringify(pi.permissions.rules.current().entries), before);
    });
  }

  test(`${kindName}, which became another tool before the pages are opened: nothing of the old one is offered (2, 3)`, async () => {
    const box = await machine();
    await trusting(box);
    const pi = await startPi(box, { tools: [...BUILTINS, kind.tool], answer: once });
    for (let i = 0; i < 3; i++) await pi.call(...kind.call);
    pi.tools = [...BUILTINS, kind.changed];
    pi.permissions.catalog.invalidate();
    await throughPages(pi, "log", [kind.rule], /^Always allow/);
    assert.deepEqual(toolRules(pi), [], "and nothing to remember on the log page");
  });

  test(`${kindName}, allowed on the tools page after it became another tool: the rule is for the tool as it is (2, 3)`, async () => {
    const box = await machine();
    await trusting(box);
    const pi = await startPi(box, { tools: [...BUILTINS, kind.tool], answer: (_title, options) => options.find((option) => option.startsWith("Always allow")) });
    await pi.call(...kind.call);
    pi.tools = [...BUILTINS, kind.changed];
    pi.permissions.catalog.invalidate();
    pi.ui.answer = nobody;
    assert.notEqual(await asks(pi, kind.call), "runs", "the rule for the tool as it was does not let the new one run");
    await pi.page("tools", kind.rule, "Allow");
    assert.equal(await asks(pi, kind.call), "runs", "allowed on the tools page, it runs");
    if (kind.outside) assert.equal(await asks(pi, kind.outside(box)), "asks", "and a path outside the directories is still asked about");
  });
}

// A refusal kept for a tool of the same name from elsewhere does not stand in for one of the tool as it is (8).
for (const [kindName, kind] of Object.entries(KINDS)) {
  test(`${kindName}, refused while a refusal for another tool of that name is kept: it is asked about, the kept refusal does not stand in (8)`, async () => {
    const box = await machine();
    await trusting(box);
    const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: kind.rule, decision: "deny", source: "npm:gone" } });
    pi.ui.answer = (_title, options) => options.find((option) => option === "Deny");
    for (let i = 0; i < 3; i++) assert.equal(await asks(pi, kind.call), "asks", "the kept refusal is for another tool, so this one is asked about");
  });
}

// A tool whose parameters are not known: what was kept before this was understood must not let a path through (3).
for (const origin of ["a rule kept from before"]) {
  test(`a tool whose parameters are not known, allowed by ${origin} that fixed "no input is a path": a path outside the directories is still asked about (3)`, async () => {
    const kind = KINDS["a tool whose parameters are not known"];
    const box = await machine();
    await trusting(box);
    const pi = await startPi(box, { tools: [...BUILTINS, kind.tool] });
    const { source, schema } = pi.permissions.catalog.identify(kind.tool.name);
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: kind.rule, decision: "allow", pathFields: [], source, schema } });
    pi.ui.answer = nobody;
    assert.equal(await asks(pi, kind.call), "runs");
    assert.equal(await asks(pi, kind.outside(box)), "asks");
  });
}
