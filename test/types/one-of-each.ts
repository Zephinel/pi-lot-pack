// One sequence of changes for every kind of change the rules store knows. The type requires every kind, so a new kind
// cannot be left out of the tests that use this. Imported by store-sequences.test.mjs.
import type { Change } from "../../src/permissions/rules/model.ts";

const command = (word: string) => ({ type: "command", prefix: [word], decision: "allow" }) as const;

export const ONE_OF_EACH = {
  add: [
    { kind: "add", scope: "global", rule: { type: "directory", path: "/work/notes", access: "read-and-change" } },
    { kind: "add", scope: "project", rule: command("make") },
    { kind: "add", scope: "session", rule: { type: "tool", tool: "web_search", decision: "allow", source: "pkg", schema: "h1" } },
    { kind: "add", scope: "global", rule: { type: "secret", pattern: "**/*.key" } },
  ],
  remove: [
    { kind: "add", scope: "project", rule: command("make") },
    { kind: "add", scope: "project", rule: command("npm") },
    { kind: "remove", scope: "project", rule: command("make") },
  ],
  level: [{ kind: "level", level: "strict" }, { kind: "level", level: "relaxed", session: true }],
  "reset-level": [{ kind: "level", level: "strict", session: true }, { kind: "reset-level" }],
  forget: [{ kind: "add", scope: "session", rule: command("make") }, { kind: "level", level: "strict", session: true }, { kind: "forget" }],
  asked: [{ kind: "asked", project: "/work/project" }],
  delegate: [{ kind: "delegate", settings: { answering: { provider: "p", model: "m", sends: "f" }, bar: "high" } }, { kind: "delegate", settings: { answering: undefined } }],
  assignable: [{ kind: "assignable", add: ["MY_FLAG"] }, { kind: "assignable", remove: ["MY_FLAG"] }],
} satisfies { [K in Change["kind"]]: readonly Change[] };
