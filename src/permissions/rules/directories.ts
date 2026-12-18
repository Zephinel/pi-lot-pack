/** How careful to be when a directory is about to be trusted. */
export type DirectoryRisk = "refuse" | "confirm" | "ok";

const CREDENTIALS = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config/gh"];
const BROAD = ["Downloads", "Desktop", ".pi/agent"];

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
 * resolved, the same ones as for removals; `/var/tmp` counts as well.
 */
export function directoryRisk(path: string, home: string, temporary: readonly string[]): DirectoryRisk {
  if (tooBroad(path, home)) return "refuse";
  if (BROAD.some((name) => inside(`${home}/${name}`, path) || path === `${home}/${name}`)) return "confirm";
  if (temporary.some((directory) => inside(directory, path)) || /^\/(?:private\/)?var\/tmp(?:\/|$)/.test(path) || /(?:^|\/)node_modules(?:\/|$)/.test(path)) return "confirm";
  return "ok";
}

/** A skill as Pi loaded it; only what is needed from Pi's `Skill`. */
export interface LoadedSkill { filePath: string; baseDir: string; sourceInfo?: { scope?: string } }

/**
 * What reading a loaded skill needs, resolved: the folder of a `SKILL.md`, which Pi tells the model to read and to resolve
 * paths against, else the file alone, as Pi loads any `.md` file it is pointed to and that says nothing of its folder. Only
 * skills from the user's own settings: a file in a project cannot open anything (hard gate 6), and those skills are in the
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
