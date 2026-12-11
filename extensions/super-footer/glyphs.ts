/**
 * Whether the terminal likely draws Nerd Font characters, for `glyphs: "auto"`. A program cannot ask
 * the terminal which font it uses, nor whether a character was drawn, so this is a guess from two signs, either enough:
 *
 * - the terminal brings the symbols itself: Ghostty, WezTerm and kitty have the Nerd Font symbols built in, whatever the
 *   main font (other footer extensions guess by terminal too);
 * - a Nerd Font is installed: a font file whose name says Nerd Font or `NF`. Over SSH the fonts here are not the
 *   terminal's, so only the first sign counts.
 *
 * A wrong guess shows boxes or plain blocks; `glyphs` set to `nerd` or `unicode` overrides it.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** Terminals with the Nerd Font symbols built in. */
export function terminalHasSymbols(env: Env): boolean {
  const program = (env.TERM_PROGRAM ?? "").toLowerCase();
  return program === "ghostty" || program === "wezterm" || env.TERM === "xterm-kitty" || env.TERM === "xterm-ghostty"
    || Boolean(env.KITTY_WINDOW_ID || env.GHOSTTY_RESOURCES_DIR || env.WEZTERM_EXECUTABLE);
}

/** A font file named as a Nerd Font: `… Nerd Font …`, `…NerdFont…`, or `NF` as a word (`MesloLGS NF Regular.ttf`). */
export const isNerdFontFile = (name: string): boolean =>
  /\.(ttf|otf|ttc)$/i.test(name) && (/nerd ?font/i.test(name) || /(^|[\s_-])NF([\s_.-]|$)/.test(name));

/** The folders fonts are installed in, for this system. */
export function fontFolders(env: Env, platform: string): string[] {
  const home = env.HOME ?? env.USERPROFILE ?? "";
  if (platform === "darwin") return [join(home, "Library/Fonts"), "/Library/Fonts"];
  if (platform === "win32") return [join(env.LOCALAPPDATA ?? "", "Microsoft/Windows/Fonts"), join(env.WINDIR ?? "C:/Windows", "Fonts")];
  return [join(home, ".local/share/fonts"), join(home, ".fonts"), "/usr/share/fonts", "/usr/local/share/fonts"];
}

/** File names under the folders, a folder that cannot be read left out. */
const namesIn = (folder: string): string[] => {
  try { return readdirSync(folder, { recursive: true }).map(String); } catch { return []; }
};

export function nerdFontLikely(env: Env = process.env, platform: string = process.platform, list: (folder: string) => readonly string[] = namesIn): boolean {
  if (terminalHasSymbols(env)) return true;
  if (env.SSH_CONNECTION || env.SSH_TTY) return false;
  return fontFolders(env, platform).some((folder) => list(folder).some((name) => isNerdFontFile(name.split(/[\\/]/).at(-1)!)));
}
