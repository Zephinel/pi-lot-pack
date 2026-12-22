/**
 * The network shares mounted on this computer, read from its mount table: what `mount` prints on a Mac, `/proc/mounts`
 * on Linux. Reading the table is the only part that runs anything; what it says is read by `readMounts`, which a test
 * gives any text. A line that cannot be read is not a share. Windows is not read: its shares are not in a mount table.
 */
import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { mounted } from "./drivers/fs.ts";
import { sep } from "node:path";

export interface Mount {
  /** What is mounted, as the table says it: `//user@server/share`, `server:/export`. */
  readonly source: string;
  /** Where, as an absolute path. */
  readonly point: string;
  readonly type: string;
}

/** The types of a file system that is on another computer. */
const NETWORK = /^(smbfs|smb3?|cifs|nfs4?|afpfs|webdav|davfs2?|fuse\.sshfs|sshfs|fuse\.rclone)$/i;

/** `\040` and the like, as Linux writes a space or a tab in a path of its table. */
const unescaped = (text: string): string => text.replace(/\\([0-7]{3})/g, (_all, code: string) => String.fromCharCode(parseInt(code, 8)));

/** A Mac's source as people read it: `%20` as a space. */
const decoded = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };

/** The network shares in `text`, a mount table of `platform`. */
export function readMounts(text: string, platform: NodeJS.Platform): Mount[] {
  const found: Mount[] = [];
  for (const line of text.split("\n")) {
    if (platform === "darwin") {
      // //sam@nas.local/Pi%20files on /Volumes/Pi files (smbfs, nodev, nosuid, mounted by sam)
      const match = /^(.+?) on (\/.*) \(([^,)]+)(?:, [^()]*)?\)$/.exec(line);
      if (match && NETWORK.test(match[3]!)) found.push({ source: decoded(match[1]!), point: match[2]!, type: match[3]! });
    } else {
      // nas.local:/export /mnt/pi\040files nfs4 rw,relatime 0 0
      const parts = line.split(" ");
      if (parts.length >= 3 && parts[1]!.startsWith("/") && NETWORK.test(parts[2]!)) found.push({ source: unescaped(parts[0]!), point: unescaped(parts[1]!), type: parts[2]! });
    }
  }
  return found;
}

/** The mount of `mounts` that `path` is on: the one with the longest mount point that holds it. */
export function mountOf(path: string, mounts: readonly Mount[]): Mount | undefined {
  let best: Mount | undefined;
  for (const mount of mounts) {
    const inside = path === mount.point || path.startsWith(mount.point.endsWith(sep) ? mount.point : `${mount.point}${sep}`);
    if (inside && (!best || mount.point.length > best.point.length)) best = mount;
  }
  return best;
}

/**
 * The folder where a drive or share that holds `path` is connected, where the system connects them by name: a Mac's
 * `/Volumes/<name>`, Linux's `/media/<user>/<name>` and `/run/media/<user>/<name>`. A typed path there whose drive or
 * share is not connected would be written to this computer's own disk.
 */
export function volumeOf(path: string, platform: NodeJS.Platform): string | undefined {
  const parts = path.split("/");
  if (platform === "darwin" && parts[1] === "Volumes" && parts[2]) return parts.slice(0, 3).join("/");
  if (platform === "linux" && parts[1] === "media" && parts[3]) return parts.slice(0, 4).join("/");
  if (platform === "linux" && parts[1] === "run" && parts[2] === "media" && parts[4]) return parts.slice(0, 5).join("/");
  return undefined;
}

/**
 * Whether nothing is connected at `volume`, a folder that `volumeOf` gave: it is not a link (a Mac's
 * `/Volumes/Macintosh HD` links to `/`) and nothing is mounted there. A folder that is not there is not connected.
 */
export async function unconnected(volume: string): Promise<boolean> {
  try {
    if ((await lstat(volume)).isSymbolicLink()) return false;
  } catch { return true; }
  return !(await mounted(volume));
}

/** The network shares mounted on this computer now; none where the table cannot be read, or once `signal` stops the reading. */
export async function networkMounts(signal?: AbortSignal, platform: NodeJS.Platform = process.platform): Promise<Mount[]> {
  try {
    if (platform === "darwin") {
      const text = await new Promise<string>((resolve, reject) => execFile("mount", { encoding: "utf8", timeout: 10_000, ...(signal ? { signal } : {}) }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
      return readMounts(text, platform);
    }
    if (platform === "linux") return readMounts(await readFile("/proc/mounts", { encoding: "utf8", ...(signal ? { signal } : {}) }), platform);
  } catch { /* no table: no share */ }
  return [];
}

/**
 * The options of a folder location: where a sync checks first that it is still connected (`mount`: the share, or else the
 * drive), and whether it is on a network share (`share`), which cannot be told later while it is not connected.
 */
export function folderOptions(folder: string, share: Mount | undefined, volume: string | undefined): Record<string, unknown> {
  const mount = share?.point ?? volume;
  return { folder, ...(mount ? { mount } : {}), ...(share ? { share: true } : {}) };
}
