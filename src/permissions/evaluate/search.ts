/**
 * Pi's grep searching a folder. ripgrep opens every file it finds there, `.env` too where
 * .gitignore does not leave it out, and a glob of the model's that picks files (`*`) overrides .gitignore. What it would
 * open is listed with the same ripgrep, flags and glob, and each file is judged by what keeps `read` from it
 * (`protection`): a secret, or a folder the user refused. Refused folders are left out whole, before anything is listed.
 * Nothing is translated from the rules into ripgrep's globs: the files and folders left out are named one by one.
 */
import { builtInSecrets } from "./defaults.ts";
import { contains, expandHome, protection, resolveAbsolute, resolvePath } from "./paths.ts";
import type { Environment, Rules } from "./types.ts";

const PASSING = new WeakMap<Rules, { full: Rules; own: Rules }>();
/** You Shall Pass rule views: full Balanced view for logging, and user-only view without built-in secrets/configs. */
export function passingViewsOf(rules: Rules): { full: Rules; own: Rules } {
  let views = PASSING.get(rules);
  if (!views) {
    const full: Rules = { ...rules, level: "balanced" };
    const builtIn = [...builtInSecrets(rules.pi?.folder), ...(rules.ownSecrets ?? [])];
    views = { full, own: { ...full, secrets: rules.secrets.filter((pattern) => !builtIn.includes(pattern)), ownSecrets: [], configPaths: [] } };
    PASSING.set(rules, views);
  }
  return views;
}

/** The rules a search of Pi's grep is judged and rewritten by: in You Shall Pass, only the user's own protections. */
export function searchRules(rules: Rules): Rules {
  return rules.level === "pass" ? passingViewsOf(rules).own : rules;
}

export type SearchPlan =
  /** Nothing kept from `read` is read: the call goes on as it is. */
  | { kind: "plain" }
  /** The call goes on with this glob, which leaves the secret files and the refused folders out. */
  | { kind: "hide"; glob: string }
  /** The model's own glob picks this file, which `read` may not open: ripgrep would open it. */
  | { kind: "picked"; file: string; protection: "secret" | "refused" }
  /** What the search reads is not known. */
  | { kind: "unseen" };

/** At most this many files are left out by name; a search with more is asked about. */
export const MOST_LEFT_OUT = 200;

/**
 * The refused folders ripgrep would walk into from `root`, spelled as it walks: the folder searched as written, then the
 * way down from its real place. ripgrep follows no link, so a folder reached only through one is not walked into.
 */
export function refusedBelow(root: string, rules: Rules, env: Environment): string[] {
  const real = resolveAbsolute(root, env);
  return rules.directories.filter((directory) => directory.access === "blocked").flatMap((directory) => {
    const folder = resolveAbsolute(expandHome(directory.path, env.home), env);
    return folder !== real && contains(real, folder) ? [`${root === "/" ? "" : root}${folder.slice(real === "/" ? 0 : real.length)}`] : [];
  });
}

/**
 * `root`: the folder searched, absolute as written. `glob`: the model's. A glob that leaves files out (`!dist/**`) keeps
 * leaving them out: inside braces it is anchored at the folder searched, as a slash in it would have anchored it, so a
 * glob without one gets `**` in front. The glob the call goes on with is listed again, and goes on only if nothing it
 * opens is kept from `read`. `fresh`: list from the disk, not from what was kept of an earlier listing, as just before
 * the call runs (`searchOnly`); the judgement may use a listing of the last moments, as it judges a call more than once.
 */
export function searchPlan(root: string, glob: string | undefined, rules: Rules, env: Environment, fresh = false): SearchPlan {
  const folders = refusedBelow(root, rules, env);
  // Nothing protected at all (You Shall Pass without patterns of the user's and no refused folder): nothing needs listing.
  if (!rules.secrets.length && !folders.length) return { kind: "plain" };
  const search = env.search;
  if (!search) return { kind: "unseen" };
  const given = glob || undefined;
  const realRoot = resolveAbsolute(root, env);
  const rootPrefix = root === "/" ? "/" : `${root}/`;
  // Fast path: ripgrep (`rg --files`) does not follow symlinks (no `--follow`/`-L`), so intermediate directories under
  // `root` are not symlinks either; when the leaf file itself is not a symlink, its real path is `realRoot/<rel>`.
  const resolveListed = (file: string): string => {
    if (file.startsWith(rootPrefix) && env.isSymbolicLink?.(file) === false) {
      const rel = file.slice(rootPrefix.length);
      return realRoot === "/" ? `/${rel}` : `${realRoot}/${rel}`;
    }
    return resolvePath(file, env.cwd, env);
  };
  const checked = new Map<string, "secret" | "refused" | undefined>();
  const kept = (file: string) => {
    if (checked.has(file)) return checked.get(file);
    const result = protection(resolveListed(file), rules, env, file);
    checked.set(file, result);
    return result;
  };
  const picks = given !== undefined && !given.startsWith("!");
  const own = picks ? undefined : given?.slice(1).replace(/^(?:\.\/)+/, "");
  const leaving = (files: readonly string[]) => `!{${[...(own ? [own.includes("/") ? own : `**/${own}`] : []), ...search.leavingOut(root, [...folders, ...files])].join(",")}}`;
  // A glob of the model's that picks files cannot also leave folders out: what it picks is listed whole.
  const first = picks || !folders.length ? given : leaving([]);
  const listed = search.files(root, first, fresh);
  if (!listed) return { kind: "unseen" };
  const found = listed.filter((file) => kept(file) !== undefined);
  if (picks) return found.length ? { kind: "picked", file: found[0]!, protection: kept(found[0]!)! } : { kind: "plain" };
  if (!found.length) return first === given ? { kind: "plain" } : { kind: "hide", glob: first! };
  if (found.length > MOST_LEFT_OUT) return { kind: "unseen" };
  const hiding = leaving(found);
  const again = search.files(root, hiding, fresh);
  return again && !again.some((file) => kept(file) !== undefined) ? { kind: "hide", glob: hiding } : { kind: "unseen" };
}
