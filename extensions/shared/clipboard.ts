import { spawn } from "node:child_process";
import { platform } from "node:os";

import { onStop } from "./stop.ts";

/**
 * Copies text to the system clipboard: the platform's own program first (pbcopy, clip, wl-copy, xclip, xsel), then the
 * terminal's clipboard (OSC 52) over SSH or when none of them worked. Used by every extension that copies.
 * The errors it throws are for its callers, which show words of their own.
 */
const CLIPBOARD_TIMEOUT_MS = 5000;
const MAX_OSC52_ENCODED_LENGTH = 100_000;

function isWaylandSession(env = process.env): boolean {
  return Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === "wayland";
}

function isRemoteSession(env = process.env): boolean {
  return Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.MOSH_CONNECTION);
}

/**
 * Where the text is now. `here`: in the clipboard of the computer the user sits at, or sent to their terminal, which does
 * not say whether it took it. `remote-only`: in a remote session, only in the clipboard of the remote computer.
 */
export type Copied = { readonly where: "here" } | { readonly where: "remote-only"; readonly why: "too-long" | "failed" };

export async function copyToClipboard(text: string, options: {
  signal?: AbortSignal;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  spawn?: typeof spawn;
  output?: Pick<NodeJS.WriteStream, "write">;
  timeoutMs?: number;
  /** The clock the time limit is counted by: a test gives its own, as it moves the timers by hand. */
  now?: () => number;
} = {}): Promise<Copied> {
  const signal = options.signal;
  const now = options.now ?? (() => performance.now());
  const deadline = now() + (options.timeoutMs ?? CLIPBOARD_TIMEOUT_MS);
  const env = options.env ?? process.env;
  const p = options.platform ?? platform();
  const commands: Array<[string, string[]]> = p === "darwin" ? [["pbcopy", []]]
    : p === "win32" ? [["clip", []]] : [
      ...(env.TERMUX_VERSION ? [["termux-clipboard-set", []] as [string, string[]]] : []),
      ...(isWaylandSession(env) && env.WAYLAND_DISPLAY ? [["wl-copy", []] as [string, string[]]] : []),
      ...(env.DISPLAY ? [["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]] as Array<[string, string[]]> : []),
    ];
  let expired = false;
  const remaining = () => expired ? 0 : Math.max(0, deadline - now());
  const cancelled = () => { if (signal?.aborted) throw new Error("clipboard copy cancelled"); };
  let copied = false;
  for (const [command, args] of commands) {
    cancelled();
    if (remaining() === 0) break;
    try {
      await new Promise<void>((resolve, reject) => {
        const child = (options.spawn ?? spawn)(command, args, { stdio: ["pipe", "ignore", "ignore"], env });
        let failure: Error | undefined;
        let finishedInput = false;
        const abort = () => stop(new Error("clipboard copy cancelled"));
        const stop = (error: Error) => {
          failure ??= error;
          // Only this operation's process is owned here. SIGKILL also settles
          // backends which ignore SIGTERM; close remains the completion event.
          child.kill("SIGKILL");
        };
        const timer = setTimeout(() => { expired = true; stop(new Error("clipboard copy timed out")); }, remaining());
        let stopListening = () => {};
        const cleanup = () => { clearTimeout(timer); stopListening(); };
        child.once("error", error => { failure ??= error; });
        child.stdin?.once("error", error => stop(error));
        child.stdin?.once("finish", () => { finishedInput = true; });
        child.once("close", code => {
          cleanup();
          if (failure || code !== 0 || !finishedInput || signal?.aborted) reject(failure ?? new Error("clipboard backend failed"));
          else resolve();
        });
        child.stdin?.end(text);
        stopListening = onStop(signal, abort);
      });
      copied = true;
      break;
    } catch { cancelled(); }
  }
  cancelled();
  const remote = isRemoteSession(env);
  if (remote || !copied) {
    const encoded = Buffer.from(text).toString("base64");
    if (encoded.length <= MAX_OSC52_ENCODED_LENGTH && remaining() > 0) {
      try {
        await new Promise<void>((resolve, reject) => {
          const abort = () => finish(new Error("clipboard copy cancelled"));
          let settled = false;
          let stopListening = () => {};
          const finish = (error?: Error | null) => {
            if (settled) return;
            settled = true; clearTimeout(timer); stopListening();
            if (error) reject(error); else resolve();
          };
          const timer = setTimeout(() => finish(new Error("clipboard output timed out")), remaining());
          stopListening = onStop(signal, abort);
          try { (options.output ?? process.stdout).write(`\x1b]52;c;${encoded}\x07`, finish); }
          catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
        });
        return { where: "here" };
      } catch { cancelled(); }
    }
    if (copied) return { where: "remote-only", why: encoded.length > MAX_OSC52_ENCODED_LENGTH ? "too-long" : "failed" };
  }
  if (!copied) throw new Error("clipboard copy failed");
  return { where: "here" };
}
