import { part, type FooterModule } from "./types.ts";

/** The directory with the home directory as `~`. */
export function homeRelative(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const base = home.endsWith("/") ? home.slice(0, -1) : home;
  if (cwd === base) return "~";
  return cwd.startsWith(`${base}/`) ? `~${cwd.slice(base.length)}` : cwd;
}

/** `~/Development/pi-lot-pack` → `~/D/pi-lot-pack`: every part between the first and the last is cut to its first letter. */
export function abbreviate(path: string): string {
  const parts = path.split("/");
  if (parts.length <= 2) return path;
  return parts.map((name, index) => (index === 0 || index === parts.length - 1 || name === "" ? name : [...name][0])).join("/");
}

export const cwd: FooterModule = {
  id: "cwd",
  group: "system",
  priority: 60,
  forms(snapshot) {
    const full = homeRelative(snapshot.cwd, snapshot.home);
    const last = full.split("/").filter(Boolean).pop() ?? full;
    return { full: [part(full, "muted")], short: [part(abbreviate(full), "muted")], min: [part(last, "muted")] };
  },
  values: {
    path: (snapshot) => [part(homeRelative(snapshot.cwd, snapshot.home), "muted")],
    short: (snapshot) => [part(abbreviate(homeRelative(snapshot.cwd, snapshot.home)), "muted")],
    name: (snapshot) => { const full = homeRelative(snapshot.cwd, snapshot.home); return [part(full.split("/").filter(Boolean).pop() ?? full, "muted")]; },
  },
};
