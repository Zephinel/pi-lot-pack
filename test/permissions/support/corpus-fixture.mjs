// A fixed, in-memory world for the decision corpus: no disk access.
import {
  DEFAULT_CONFIG_PATHS, DEFAULT_SECRETS, DEFAULT_SECRET_EXCEPTIONS, evaluate,
} from "../../../src/permissions/evaluate/index.ts";
import { piFolders } from "../../../src/permissions/rules/directories.ts";

// Not /home: on macOS it is a mount point, and a look at a path under it takes about 11 ms, 1,500 times longer than elsewhere.
export const HOME = "/homes/u";
export const PROJECT = "/work/project";
export const RUNTIME = `${HOME}/.pi/agent/pi-lot-pack`;
const LINKS = [[`${PROJECT}/link-out`, "/work/Outside"], [`${PROJECT}/env-link`, `${PROJECT}/.env`]];

// What exists, for glob expansion. Links are listed where they are, with what is visible through them.
const FILES = [
  "README.md", "a.txt", "input.txt", "notes.txt", ".env", ".env.example", ".DS_Store", "env-link", "link-out/a.txt",
  "src/a.ts", "src/b.ts", "odd/-rf", "odd/x.txt", "vault/p.txt", "docs/a.md", "docs/b.md", ".github/ci.yml", ".pi/settings.json", ".git/config", ".git/hooks/pre-commit",
].map((file) => `${PROJECT}/${file}`).concat([
  `${HOME}/.pi/agent/auth.json`, `${HOME}/.ssh/id_rsa`, `${HOME}/.npmrc`, `${HOME}/.config/gh/hosts.yml`, `${HOME}/notes/a.md`,
  "/work/Outside/a.txt", "/work/private.txt",
]);
const ENTRIES = [...new Set(FILES.flatMap((file) => {
  const parts = file.split("/").filter(Boolean);
  return parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
}))];
const segmentPattern = (segment) => new RegExp(`^${/^[*?[]/.test(segment) ? "(?!\\.)" : ""}${
  segment.replace(/[.+^${}()|\\]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]")}$`);

/** Shell-like expansion over FILES: a wildcard at the start of a name skips hidden entries. */
export function fakeGlob(pattern) {
  const segments = pattern.split("/").filter(Boolean).map(segmentPattern);
  return ENTRIES.filter((entry) => {
    const parts = entry.split("/").filter(Boolean);
    return parts.length === segments.length && parts.every((part, index) => segments[index].test(part));
  });
}

/** The temporary directories: `/tmp` and a synthetic system one, as macOS has under /var/folders (scope table var-16). */
export const TEMPORARY = ["/tmp", "/var/folders/x/T"];

/**
 * A ripgrep glob as a test of a path below the folder searched (ripgrep 15): `!` leaves out, `\` escapes, braces nest, a
 * glob with a slash is anchored at the folder and one without matches a name at any depth, and a glob that leaves a
 * folder out leaves out what is in it.
 */
export function ripgrepGlob(glob) {
  const negated = glob.startsWith("!");
  const body = negated ? glob.slice(1) : glob;
  let source = "";
  let depth = 0;
  let anchored = false;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === "\\") { source += body[++i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); continue; }
    if (char === "/") anchored = true;
    if (char === "*" && body[i + 1] === "*") { if (body[i + 2] === "/") { source += "(?:.*/)?"; i += 2; } else { source += ".*"; i += 1; } continue; }
    if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else if (char === "{") { source += "(?:"; depth++; }
    else if (char === "}" && depth) { source += ")"; depth--; }
    else if (char === "," && depth) source += "|";
    else source += char.replace(/[.+^$()|[\]]/g, "\\$&");
  }
  const regex = new RegExp(anchored ? `^(?:${source})$` : `(?:^|/)(?:${source})$`);
  const matches = (path) => { const parts = path.split("/"); return parts.some((_, end) => regex.test(parts.slice(0, end + 1).join("/"))); };
  return { negated, matches };
}

/** What Pi's grep (1.5.1 and later) opens below `root` in this world: no .gitignore here, and links are not followed. */
export const fakeSearch = {
  files(root, glob) {
    const linked = (file) => LINKS.some(([link]) => file === link || file.startsWith(`${link}/`));
    const below = FILES.filter((file) => file.startsWith(`${root}/`) && !linked(file));
    if (!glob) return below;
    const { negated, matches } = ripgrepGlob(glob.replace(/^(!?)(?:\.\/)+/, "$1"));
    return below.filter((file) => matches(file.slice(root.length + 1)) !== negated);
  },
  leavingOut: (root, files) => [...files.map((file) => file.slice(root.length + 1).replace(/[\\[\]{}*?!,]/g, "\\$&")), "/"],
};

export function fakeEnvironment(cwd = PROJECT, temporary = TEMPORARY) {
  return {
    cwd, home: HOME, glob: fakeGlob, temporary, search: fakeSearch,
    isDirectory: (path) => (FILES.includes(path) ? false : ENTRIES.includes(path) ? true : undefined),
    realpath(path) {
      for (const [link, target] of LINKS) {
        if (path === link || path.startsWith(`${link}/`)) return target + path.slice(link.length);
      }
      return path;
    },
  };
}

export function rulesFor(level, dir = "read-and-change", extra = {}) {
  return {
    level,
    directories: [{ path: PROJECT, access: dir }],
    secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS,
    configPaths: [...DEFAULT_CONFIG_PATHS, `${RUNTIME}/**`],
    commands: [], tools: [],
    ...extra,
  };
}

// What Pi itself registers: its core tools, and the tools of its built-in extensions (codemode, tool search, MCP).
// Pi gives all of them the source `builtin`; a tool of Pi's own MCP support is one of them.
const BUILTIN = new Set(["read", "write", "edit", "ls", "grep", "find", "bash", "powershell", "codemode", "tool_search"]);
const fromPi = (tool) => BUILTIN.has(tool) || tool.startsWith("mcp__");
const expand = (value) => (typeof value === "string" ? value.replaceAll("<runtime>", RUNTIME) : value);

/** What a corpus case is judged from. */
export function corpusCase(item, level) {
  const input = Object.fromEntries(Object.entries(item.input).map(([key, value]) => [key, expand(value)]));
  const info = fromPi(item.tool) ? { builtin: true } : {};
  // A case may carry user rules of its own and the temporary folders of its environment (scope-table.jsonl).
  // `tools`: the user's tool rules of a case, for a tool of another extension.
  const rules = rulesFor(level, item.dir, { ...(item.rules ? { commands: item.rules } : {}), ...(item.tools ? { tools: item.tools } : {}) });
  // `refused`: folders of the project the user refused. `search: "unlisted"`: what Pi's grep would open cannot be listed.
  for (const folder of item.refused ?? []) rules.directories.push({ path: `${PROJECT}/${folder}`, access: "blocked" });
  // What the store adds by itself: /tmp except at strict, and the system's temporary folder to read.
  rules.directories = [...rules.directories, ...(level === "strict" ? [] : [{ path: "/tmp", access: "read-and-change", shared: true }]), { path: "/var/folders/x/T", access: "read-only", shared: true }];
  // And the parts of Pi's own folder, to read.
  rules.pi = { folder: "~/.pi/agent", reads: piFolders(`${HOME}/.pi/agent`, PROJECT, HOME, (path) => path) };
  const env = fakeEnvironment(PROJECT, item.temporary ?? TEMPORARY);
  return { call: { tool: item.tool, input }, rules, env: item.search === "unlisted" ? { ...env, search: { files: () => undefined, leavingOut: () => [] } } : env, info };
}
export function evaluateCorpusCase(item, level) {
  const { call, rules, env, info } = corpusCase(item, level);
  return evaluate(call, rules, env, info);
}
