/**
 * The places of this computer that what is sent to a model never names: the home and project folders become
 * placeholders, and the user's and the machine's name are removed.
 */
export interface Places { home: string; project: string; user: string; host: string }

const MAX_TEXT = 500;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A path or a text with the project and home directories as placeholders, the user's and the machine's name removed, cut at `max`. */
export function clean(text: string, places: Places, max = MAX_TEXT): string {
  let result = text;
  // The project first: it usually lies inside home.
  for (const [path, placeholder] of [[places.project, "<project>"], [places.home, "<home>"]] as const) {
    if (path.length > 1) result = result.replaceAll(path, placeholder);
  }
  for (const [name, placeholder] of [[places.user, "<user>"], [places.host, "<host>"]] as const) {
    if (name.length >= 3) result = result.replace(new RegExp(`(?<![A-Za-z0-9])${literal(name)}(?![A-Za-z0-9])`, "g"), placeholder);
  }
  return result.length > max ? `${result.slice(0, max)}<cut:${result.length}>` : result;
}
