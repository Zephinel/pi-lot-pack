/** Turns a non-shell tool call into path facts. */
import { writtenAsPath } from "./paths.ts";
import type { Access, ToolCall, ToolInfo, ToolRule } from "./types.ts";
import { table } from "./table.ts";

const FILE_TOOLS: Record<string, { access: Access; defaultPath?: string }> = table({
  read: { access: "read" }, write: { access: "write" }, edit: { access: "write" },
  ls: { access: "list", defaultPath: "." }, grep: { access: "read", defaultPath: "." }, find: { access: "list", defaultPath: "." },
});

const PATH_FIELD = /^(?:path|paths|file|files|file_?path|file_?name|filename|dir|directory|folder|root|cwd|target|src|source|dest|destination|output|out(?:put)?_?file|input_?file)$/i;
/** Names that may mean a path or something else: a selector, a branch, a format. What they hold is a path only by a guess. */
const LOOSE_FIELD = /^(?:root|target|src|source|dest|destination|output)$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function strings(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}

export interface ToolPaths {
  /** Name used for rules: the tool's own. A tool of Pi's MCP support is `mcp__<server>__<tool>`, a tool like any other. */
  ruleName: string;
  /** The rule for `ruleName`. */
  rule?: ToolRule;
  /** The arguments the tool receives. */
  target: Record<string, unknown>;
  builtinFile: boolean;
  /** `guessed`: taken for a path by the input's name alone, and that name may mean something else. */
  paths: { raw: string; access: Access; guessed?: boolean }[];
  pathFields: string[];
  /**
   * Whether `pathFields` hold for every call of the tool: its parameters are known. Where they are
   * not, the fields are read off this one call's inputs, and say nothing of the next.
   */
  settled: boolean;
}

/** Path fields named by the schema, or failing that by the input itself. */
export function inferPathFields(parameters: unknown, input: Record<string, unknown>): string[] {
  const properties = isRecord(parameters) && isRecord(parameters.properties) ? Object.keys(parameters.properties) : [];
  const names = properties.length ? properties : Object.keys(input);
  return names.filter((field) => PATH_FIELD.test(field));
}

/** Pi's own file tool, or one put in its place with exactly its parameters: its `path` is the file it opens. */
export function fileTool(tool: string, info: ToolInfo | undefined): { access: Access; defaultPath?: string } | undefined {
  const file = FILE_TOOLS[tool];
  return file && (info?.builtin !== false || info?.fileShape === true) ? file : undefined;
}

export function toolPaths(call: ToolCall, info: ToolInfo | undefined, rules: readonly ToolRule[]): ToolPaths {
  const file = fileTool(call.tool, info);
  const input = isRecord(call.input) ? call.input : {};
  if (file) {
    const given = strings(input.path);
    const raw = given.length ? given : file.defaultPath ? [file.defaultPath] : [];
    return { ruleName: call.tool, rule: rules.find((item) => item.tool === call.tool), target: input, builtinFile: true, paths: raw.map((path) => ({ raw: path, access: file.access })), pathFields: ["path"], settled: true };
  }

  const ruleName = call.tool;
  const target = input;
  const parameters = info?.parameters;
  const rule = rules.find((item) => item.tool === ruleName);
  // Where the tool's parameters are known, a rule's word on which are paths stands, and failing that the schema's.
  // Where they are not, no list can be complete: each call's own inputs are looked at as well, whatever a rule says.
  const settled = isRecord(parameters) && isRecord(parameters.properties) && Object.keys(parameters.properties).length > 0;
  const inferred = inferPathFields(parameters, target);
  const pathFields = settled ? (rule?.pathFields ? [...rule.pathFields] : inferred) : [...new Set([...(rule?.pathFields ?? []), ...inferred])];
  // What the tool does with them is not known: it may write, so configuration stays protected. Only a rule's own word
  // on one of its own path inputs says otherwise: an input it does not list as a path is not read-only by a stray name.
  const onlyRead = new Set(rule?.readFields?.filter((field) => rule.pathFields?.includes(field)));
  // Under a loose name, a value written as a path is one (`~/.ssh`, `./x`, `/etc/x`), and a bare word (`.env`, which is
  // also a selector) is a guess. A rule that lists the input among the paths does not make it certain: the list was read
  // off the same names when the rule was made.
  const guessed = (field: string, raw: string) => LOOSE_FIELD.test(field) && !writtenAsPath(raw);
  const paths = pathFields.flatMap((field) => strings(target[field]).map((raw) => ({ raw, access: onlyRead.has(field) ? "read" as const : "unknown" as const, ...(guessed(field, raw) ? { guessed: true } : {}) })));
  return { ruleName, rule, target, builtinFile: false, paths, pathFields, settled };
}
