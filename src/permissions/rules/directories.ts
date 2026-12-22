import { PI_FOLDER } from "../evaluate/defaults.ts";

/** How careful to be when a directory is about to be trusted. */
export type DirectoryRisk = "refuse" | "confirm" | "ok";

const CREDENTIALS = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config/gh"];
const BROAD = ["~/Downloads", "~/Desktop", PI_FOLDER];

/**
 * Whether a typed command or path holds a line break or another control character. A folder can be named so, but in a
 * path that was typed, pasted or read from a file it means that more than the path came along.
 */
export const hasControl = (typed: string): boolean => /[\u0000-\u001f\u007f-\u009f]/.test(typed);

const inside = (parent: string, child: string) => child === parent || child.startsWith(`${parent === "/" ? "" : parent}/`);

/** Whether Pi can never be let loose in all of `path`: the root, the home or a directory around it, a credentials directory. */
export function tooBroad(path: string, home: string): boolean {
  return path === "/" || inside(path, home) || CREDENTIALS.some((name) => inside(`${home}/${name}`, path));
}

/**
 * `path` and `home` are absolute and already resolved. `temporary`: the temporary directories of this computer,
 * resolved, the same ones as for removals; `/var/tmp` counts as well. `piFolder`: Pi's own folder, as in the rules.
 */
export function directoryRisk(path: string, home: string, temporary: readonly string[], piFolder = PI_FOLDER): DirectoryRisk {
  if (tooBroad(path, home)) return "refuse";
  if ([...BROAD, piFolder].some((folder) => inside(folder.startsWith("~/") ? `${home}/${folder.slice(2)}` : folder, path))) return "confirm";
  if (temporary.some((directory) => inside(directory, path)) || /^\/(?:private\/)?var\/tmp(?:\/|$)/.test(path) || /(?:^|\/)node_modules(?:\/|$)/.test(path)) return "confirm";
  return "ok";
}

/** A skill as Pi loaded it; only what is needed from Pi's `Skill`. */
export interface LoadedSkill { filePath: string; baseDir: string; sourceInfo?: { scope?: string } }

/**
 * What reading a loaded skill needs, resolved: the folder of a `SKILL.md`, which Pi tells the model to read and to resolve
 * paths against, else the file alone, as Pi loads any `.md` file it is pointed to and that says nothing of its folder. Only
 * skills from the user's own settings: a file in a project cannot open anything, and those skills are in the
 * project anyway. A folder that would be too broad (the home folder, what lies around it, a credentials folder, also behind
 * a link) gives way to the file. Secrets and refused folders are decided first, wherever this leads (`zoneOf`).
 */
export function skillReads(skills: readonly LoadedSkill[], home: string, resolve: (path: string) => string): string[] {
  const realHome = resolve(home);
  const reads = new Set<string>();
  for (const skill of skills) {
    if (skill.sourceInfo?.scope !== "user") continue;
    const file = resolve(skill.filePath);
    const folder = skill.filePath.endsWith("/SKILL.md") ? resolve(skill.baseDir) : undefined;
    reads.add(folder && !tooBroad(folder, realHome) ? folder : file);
  }
  return [...reads];
}

/**
 * What Pi keeps in its own folder that Pi may read without asking: what it is extended with, its own programs, and its
 * settings. A list of what is open, not of what is closed: a name it misses is asked about, where one missing from the
 * other list would be read. Left out: `models.json`, `mcp.json` and other extensions' files, which can hold a key, the
 * other projects' conversations, and this package's folder, whose log has every project's commands.
 */
const PI_READABLE = ["agents", "extensions", "git", "npm", "prompts", "skills", "themes", "install", "bin", "settings.json", "keybindings.json", "SYSTEM.md", "APPEND_SYSTEM.md", "AGENTS.md"];

/**
 * The parts of Pi's own folder open to read, resolved, with the conversations held in `cwd`, whose folder Pi names after it (`/a/b-c`
 * and `/a/b/c` share one). One that leads to the home folder, around it or to a credentials folder is left out.
 */
export function piFolders(piFolder: string, cwd: string, home: string, resolve: (path: string) => string): string[] {
  const conversations = `sessions/--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
  return [...PI_READABLE, conversations].map((name) => resolve(`${piFolder}/${name}`)).filter((path) => !tooBroad(path, home));
}

/**
 * What to open of Pi itself, whose documents Pi's own prompt sends the model to: the package's folder where a package
 * manager put it. Pi as one program says the folder that program is in, which can be a general one (`~/.local/bin`): then
 * its documents and examples alone.
 */
export const piPackage = (folder: string): string[] =>
  (/[/\\]node_modules[/\\]@earendil-works[/\\]pi-coding-agent$/.test(folder) ? [folder] : ["docs", "examples", "README.md"].map((name) => `${folder}/${name}`));
