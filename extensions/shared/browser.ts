import { execFile } from "node:child_process";

/**
 * Opens `url` in the default browser of this computer. Resolves to whether the program that opens it ran without an
 * error; on a computer reached over SSH that is the remote one, so a caller says the URL as well. On Windows the URL
 * goes to `rundll32`, not to `cmd /c start`, which would take an `&` in it as the end of a command.
 */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const [program, args]: [string, string[]] = platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  return new Promise((done) => {
    execFile(program, args, { timeout: 10_000, windowsHide: true }, (error) => done(!error));
  });
}
/** Opens a folder of this computer in its file manager (Finder on macOS): the same programs take a path. */
export const openFolder = (folder: string, platform?: NodeJS.Platform): Promise<boolean> => openInBrowser(folder, platform);
