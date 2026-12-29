/**
 * What a command runs under without the sandbox mode: everything is allowed, as without any sandbox, except
 * opening the secrets, writing over them, or moving them or a folder around them away. What they cannot be read for,
 * they cannot be written for: a program takes a file it cannot read for no file, and would replace it.
 *
 * Not the sandbox package's profile: that one denies by default, which is the sandbox mode's purpose and more than
 * this asks of ordinary work. Only the content of a file is closed: names can be listed, and a new file made.
 *
 * A folder the user refused is closed whole, its names too, and nothing opens it again: no exception to the secrets and
 * no program's stored login. Its own name can still be listed in the folder that holds it.
 *
 * Which program opens what is said to the system by the program's real path, not read from the command's text: a line
 * of any shape holds, and nothing else on that line gets the file. No other implementation of this was found;
 * `process-path` is not documented, as nothing of `sandbox-exec` is. A test runs it.
 */
import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface SecretRules { secrets: readonly string[]; secretExceptions: readonly string[]; ownSecrets?: readonly string[]; directories?: readonly { path: string; access: string }[] }

/**
 * Programs and the stored logins they open. `git` is not one: it reaches them through `ssh`, or through a helper of
 * its own that the same `git` binary would be, which also reads anything else. A list, so a patch: a program it misses
 * fails, and the model asks to run it outside.
 */
export const STORED_LOGINS: Readonly<Record<string, readonly string[]>> = {
  ssh: ["~/.ssh/**"], "ssh-add": ["~/.ssh/**"], "ssh-keygen": ["~/.ssh/**"],
  gh: ["~/.config/gh/hosts.yml"], docker: ["~/.docker/**"], kubectl: ["~/.kube/**"],
  aws: ["~/.aws/**"], gcloud: ["~/.config/gcloud/**"], psql: ["~/.pgpass"], mysql: ["~/.my.cnf"],
};
/** Settings and a token in one file: `npm` takes it for no file when it cannot read it, and goes to another registry without a word. */
const LEFT_OPEN = new Set(["~/.npmrc"]);

const WILD = /[*?]/;
const text = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** One name, `*` and `?` staying inside it, as the rules read it: there is no other way of reading one segment. */
const segment = (name: string) => name.replace(/[.+^$(){}|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
/** A file of any kind, a named pipe too (1Password's local `.env` is one); a folder is not closed, so its names can be listed. */
const notFolder = (filter: string) => `(require-all ${filter} (require-not (vnode-type DIRECTORY)))`;

/**
 * `secrets`: false for a command that runs outside as the user or the model asked, or in You Shall Pass: then only the
 * refused folders are closed, which hold in every mode; `closes` says whether the profile closes anything at all.
 */
export function secretsProfile(rules: SecretRules, where: { home: string; resolve?: (absolute: string) => string; programs?: Readonly<Record<string, readonly string[]>>; logins?: Readonly<Record<string, readonly string[]>>; secrets?: boolean }): { profile: string; left: string[]; closes: boolean } {
  const opened = (value: string) => (value === "~" ? where.home : value.startsWith("~/") ? `${where.home}/${value.slice(2)}` : value);
  /** The filters for a pattern, the paths they name, or nothing for one a profile cannot say exactly (the rules go on judging it). */
  const filtersOf = (pattern: string): { filters: string[]; named: boolean; paths: string[] } | undefined => {
    const [, name] = /^\*\*\/([^/"]+)$/.exec(pattern) ?? [];
    if (name) return { filters: [`(regex #"^.*/${segment(name)}$")`], named: true, paths: [] };
    const whole = pattern.endsWith("/**");
    const written = opened(whole ? pattern.slice(0, -3) : pattern);
    if (!written.startsWith("/") || WILD.test(written)) return undefined;
    // The path as it is written and as it really is: the system goes by the real one, and `~/.ssh` may be a link.
    const paths = [...new Set([written, where.resolve?.(written) ?? written])];
    return { filters: paths.map((path) => `(${whole ? "subpath" : "literal"} ${text(path)})`), named: false, paths };
  };
  const left: string[] = [];
  const closed: string[] = [];
  /** What cannot be moved: by name, a file only (a virtual environment may be called `.env`); by path, the folder as well. */
  const fixed: string[] = [];
  const around = new Set<string>();
  const secrets = where.secrets === false ? [] : rules.secrets.filter((pattern) => !LEFT_OPEN.has(pattern));
  for (const pattern of secrets) {
    const found = filtersOf(pattern);
    if (!found) { left.push(pattern); continue; }
    closed.push(...found.filters.map(notFolder));
    fixed.push(...(found.named ? found.filters.map(notFolder) : found.filters));
    for (const path of found.paths) for (let folder = dirname(path); folder !== "/" && folder !== "."; folder = dirname(folder)) around.add(folder);
  }
  const open = (where.secrets === false ? [] : rules.secretExceptions).flatMap((pattern) => filtersOf(pattern)?.filters ?? []);
  // What no exception opens, closed again after them.
  const own = where.secrets === false ? [] : (rules.ownSecrets ?? []).flatMap((pattern) => filtersOf(pattern)?.filters ?? []);
  const unique = (items: readonly string[]) => [...new Set(items)].join(" ");
  const logins = Object.entries(where.programs ?? {}).flatMap(([name, programs]) => ((where.logins ?? STORED_LOGINS)[name] ?? []).filter((file) => secrets.includes(file)).flatMap((file) => (filtersOf(file)?.filters ?? [])
    .flatMap((filter) => programs.map((program) => `(allow file-read-data file-write-data file-write-unlink (require-all ${filter} (process-path ${text(program)})))`))));
  // Refused folders, as written and as they really are, and the folders around them, which could be moved away with them.
  const refused = [...new Set((rules.directories ?? []).filter((directory) => directory.access === "blocked")
    .flatMap((directory) => { const written = opened(directory.path); return written.startsWith("/") ? [written, where.resolve?.(written) ?? written] : []; }))];
  const aroundRefused = new Set<string>();
  for (const path of refused) for (let folder = dirname(path); folder !== "/" && folder !== "."; folder = dirname(folder)) aroundRefused.add(folder);
  // An empty rule would close everything. The last rule that matches wins, so what opens comes before the refused folders.
  const profile = ["(version 1)(allow default)",
    ...(closed.length ? [`(deny file-read-data ${unique(closed)})`, `(deny file-write-data ${unique(closed)})`, `(deny file-write-unlink ${unique([...fixed, ...[...around].map((folder) => `(literal ${text(folder)})`)])})`] : []),
    ...(closed.length && open.length ? [`(allow file-read-data file-write-data file-write-unlink ${unique(open)})`, ...(own.length ? [`(deny file-read-data file-write-data file-write-unlink ${unique(own)})`] : [])] : []),
    ...(closed.length ? [...new Set(logins)] : []),
    ...(refused.length ? [`(deny file-read-data file-write* ${unique(refused.map((path) => `(subpath ${text(path)})`))})`] : []),
    ...(aroundRefused.size ? [`(deny file-write-unlink ${unique([...aroundRefused].map((folder) => `(literal ${text(folder)})`))})`] : []),
  ].join("");
  return { profile, left: [...new Set(left)], closes: closed.length > 0 || refused.length > 0 };
}

const isScript = (path: string) => {
  const start = Buffer.alloc(2);
  let file: number | undefined;
  try { file = openSync(path, "r"); readSync(file, start, 0, 2, 0); return start.toString() === "#!"; } catch { return true; } finally { if (file !== undefined) closeSync(file); }
};

/**
 * Where each program really is, on a `PATH`: only what the system would run under that name itself. Not a script: the
 * process is then its interpreter, which runs anything. Not a program of another name (a version manager's shim):
 * it is one program under many names, and the real one would not get the file anyway. Not in the project or a shared temporary folder, where a
 * command can put a program of that name. A folder of the user's own, such as Homebrew's, can be written by a command
 * too; that is a known limit.
 */
export function programsOnPath(names: readonly string[], path: string, where: { cwd: string; shared: readonly string[] }): Record<string, string[]> {
  const inside = (folder: string, target: string) => target === folder || target.startsWith(`${folder}/`);
  const out: Record<string, string[]> = {};
  const folders = path.split(":").filter((folder) => folder.startsWith("/"));
  for (const name of names) {
    const found = new Set<string>();
    for (const folder of folders) {
      try {
        const real = realpathSync(join(folder, name));
        const state = statSync(real);
        if (!state.isFile() || !(state.mode & 0o111) || isScript(real) || basename(real) !== name) continue;
        if ([where.cwd, ...where.shared].some((root) => inside(root, real))) continue;
        found.add(real);
      } catch { /* not in this folder */ }
    }
    if (found.size) out[name] = [...found];
  }
  return out;
}
