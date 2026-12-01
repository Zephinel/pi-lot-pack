import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { getKeybindings, type KeyId } from "@earendil-works/pi-tui";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { platform } from "node:os";
import { dirname, join } from "node:path";

import { packageFolder } from "../shared/folder.ts";
import { onStop } from "../shared/stop.ts";
import { words } from "./copy.ts";

const CONFIG_PATH = join(packageFolder(), "copy-shortcut.json");
const DEFAULT_SHORTCUT = "ctrl+alt+y";
const CLIPBOARD_TIMEOUT_MS = 5000;
const MAX_OSC52_ENCODED_LENGTH = 100_000;

type MessageEntryLike = {
  type: "message";
  message?: unknown;
};

type AssistantMessageLike = {
  role: "assistant";
  content: unknown;
  stopReason?: unknown;
};

type ContentBlock = {
  type: string;
  text?: unknown;
  thinking?: unknown;
  name?: unknown;
  arguments?: unknown;
};

interface CopyShortcutConfig {
  shortcut: string;
  shortcutWarning?: string;
  successMessage: string;
  emptyMessage: string;
}

function defaultConfig(): CopyShortcutConfig {
  return {
    shortcut: DEFAULT_SHORTCUT,
    successMessage: words.copied,
    emptyMessage: words.nothingToCopy,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMessageEntry(entry: unknown): entry is MessageEntryLike {
  return isRecord(entry) && entry.type === "message";
}

function isAssistantMessage(message: unknown): message is AssistantMessageLike {
  return isRecord(message) && message.role === "assistant";
}

function isContentBlock(block: unknown): block is ContentBlock {
  return isRecord(block) && typeof block.type === "string";
}

function blockToPrimaryText(block: ContentBlock): string | null {
  if (block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") {
    return block.text;
  }
  if (typeof block.text === "string" && block.text.trim() !== "") {
    return block.text;
  }
  return null;
}

function blockToFallbackText(block: ContentBlock): string | null {
  const primaryText = blockToPrimaryText(block);
  if (primaryText !== null) return primaryText;

  if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim() !== "") {
    return block.thinking;
  }

  if (block.type === "toolCall" && typeof block.name === "string") {
    const args = isRecord(block.arguments) ? JSON.stringify(block.arguments) : "";
    return `[Tool: ${block.name}${args ? ` ${args}` : ""}]`;
  }

  return null;
}

function readString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback;
}

/** Normalize only chords implemented by the shared official KeyId parser.
 * Meta is ambiguous across terminals; Command is Super, never Control.
 * Modified function keys are not supported by the minimum host parser.
 */
function normalizeShortcut(shortcut: string): string | undefined {
  const parts = shortcut.trim().toLowerCase().replace(/\s+/g, "").split("+");
  if (parts.length < 2 || parts.some(part => !part)) return undefined;
  const aliases: Record<string, string> = { control: "ctrl", option: "alt", cmd: "super", command: "super" };
  const modifiers = parts.slice(0, -1).map(part => aliases[part] ?? part);
  if (new Set(modifiers).size !== modifiers.length ||
      modifiers.some(part => !["ctrl", "alt", "shift", "super"].includes(part))) return undefined;
  const key = parts.at(-1)!;
  // The minimum official parser rejects every modified Escape payload.
  const specialKeys = new Set(["enter", "return", "space", "tab", "backspace", "delete",
    "insert", "clear", "up", "down", "left", "right", "home", "end", "pageup", "pagedown"]);
  if (!/^[a-z0-9`\-=\[\]\\;',./!@#$%^&*()_|~{}:<>?]$/.test(key) && !specialKeys.has(key)) return undefined;
  // Clear has only legacy Ctrl/Shift encodings in the minimum parser.
  if (key === "clear" && (modifiers.length !== 1 || !["ctrl", "shift"].includes(modifiers[0]!))) return undefined;
  return [...["ctrl", "alt", "shift", "super"].filter(modifier => modifiers.includes(modifier)), key].join("+");
}

function writeDefaultConfig(config: CopyShortcutConfig): void {
  try {
    mkdirSync(dirname(CONFIG_PATH), { recursive: true });
    const tmpPath = `${CONFIG_PATH}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, "utf-8");
    renameSync(tmpPath, CONFIG_PATH);
  } catch {
    // Best effort only. The extension can still run with in-memory defaults.
  }
}

function loadConfig(): CopyShortcutConfig {
  const defaults = defaultConfig();

  // A link to a missing file is still there, and writing the defaults would replace it.
  if (!lstatSync(CONFIG_PATH, { throwIfNoEntry: false })) {
    writeDefaultConfig(defaults);
    return defaults;
  }

  try {
    const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf-8")) as unknown;
    if (!isRecord(parsed)) return defaults;

    const shortcut = typeof parsed.shortcut === "string" ? parsed.shortcut : defaults.shortcut;
    const normalized = normalizeShortcut(shortcut);
    return {
      shortcut: normalized ?? defaults.shortcut,
      ...(!normalized ? { shortcutWarning: words.unsupported(defaults.shortcut) } : {}),
      successMessage: readString(
        parsed.successMessage,
        defaults.successMessage,
      ),
      emptyMessage: readString(parsed.emptyMessage, defaults.emptyMessage),
    };
  } catch {
    return defaults;
  }
}

/** Changes only the shortcut. The file can be a link into a synced folder, so the link's target is what gets replaced. */
function saveShortcut(shortcut: string): void {
  const link = lstatSync(CONFIG_PATH, { throwIfNoEntry: false });
  const target = link?.isSymbolicLink() ? realpathSync(CONFIG_PATH) : CONFIG_PATH;
  const saved = link ? JSON.parse(readFileSync(target, "utf-8")) as unknown : {};
  if (!isRecord(saved) || Array.isArray(saved)) throw new Error(`${CONFIG_PATH} does not contain a JSON object.`);
  mkdirSync(dirname(target), { recursive: true });
  // A name of its own: two windows that save at once must not write into one file.
  const tmpPath = `${target}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify({ ...saved, shortcut }, null, 2)}\n`, "utf-8");
  renameSync(tmpPath, target);
}

/**
 * Pi's own keys that an extension's shortcut cannot take: Pi skips such a shortcut when it loads. The
 * list is Pi's `RESERVED_KEYBINDINGS_FOR_EXTENSION_CONFLICTS`, which Pi does not export;
 * `test/copy-shortcut-key-contract.test.mjs` fails when Pi's list changes.
 */
export const PI_RESERVED = [
  "app.interrupt", "app.clear", "app.exit", "app.suspend", "app.thinking.cycle", "app.model.cycleForward",
  "app.model.cycleBackward", "app.model.select", "app.tools.expand", "app.thinking.toggle", "app.editor.external",
  "app.message.copy", "app.message.followUp", "tui.input.submit", "tui.select.confirm", "tui.select.cancel",
  "tui.input.copy", "tui.editor.deleteToLineEnd",
] as const;

/** The action of Pi's that holds `shortcut` now, with the user's own keybindings, when Pi would skip it. */
function reservedBy(shortcut: string): string | undefined {
  try {
    const keys = getKeybindings();
    return PI_RESERVED.find((action) => keys.getKeys(action as never).some((key) => key.toLowerCase() === shortcut));
  } catch {
    return undefined;
  }
}

/** Saves what was typed or given, and says how that went. */
function applyShortcut(typed: string, ctx: ExtensionContext): void {
  const shortcut = normalizeShortcut(typed);
  if (!shortcut) {
    ctx.ui.notify(words.notAShortcut(typed.trim()), "warning");
    return;
  }
  const taken = reservedBy(shortcut);
  if (taken) {
    ctx.ui.notify(words.piKey(shortcut), "warning");
    return;
  }
  try {
    saveShortcut(shortcut);
    ctx.ui.notify(words.saved(shortcut), "info");
  } catch {
    ctx.ui.notify(words.notSaved(CONFIG_PATH), "warning");
  }
}

async function changeShortcut(args: string, ctx: ExtensionContext): Promise<void> {
  if (args.trim()) return applyShortcut(args, ctx);
  const current = () => ctx.ui.notify(words.current(loadConfig().shortcut), "info");
  if (!ctx.hasUI) return current();
  let typed: string | undefined;
  try {
    // Loaded when asked for: copying needs none of the shared view's modules.
    const { hold } = await import("../shared/screen.ts");
    const screen = hold(ctx);
    try { typed = await screen.context.ui.input(words.changeTitle(loadConfig().shortcut)); }
    finally { screen.end(); }
  } catch {
    return current();
  }
  if (typed?.trim()) applyShortcut(typed, ctx);
}

function extractTextFromMessage(
  message: AssistantMessageLike,
  blockToText: (block: ContentBlock) => string | null,
): string | null {
  const content = Array.isArray(message.content) ? message.content : [];
  const parts: string[] = [];
  for (const block of content) {
    if (!isContentBlock(block)) continue;
    const text = blockToText(block);
    if (text !== null) {
      parts.push(text);
    }
  }
  const joined = parts.join("\n");
  return joined.trim() === "" ? null : joined;
}

function getLastAssistantTextMatching(
  entries: readonly unknown[],
  blockToText: (block: ContentBlock) => string | null,
): string | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (!isMessageEntry(entry) || !isAssistantMessage(entry.message)) {
      continue;
    }
    const content = Array.isArray(entry.message.content)
      ? entry.message.content
      : [];
    if (entry.message.stopReason === "aborted" && content.length === 0) {
      continue;
    }
    const text = extractTextFromMessage(entry.message, blockToText);
    if (text !== null && text.trim() !== "") return text;
  }
  return null;
}

function getLastAssistantText(entries: readonly unknown[]): string | undefined {
  const primaryText = getLastAssistantTextMatching(entries, blockToPrimaryText);
  if (primaryText !== null) return primaryText;

  return getLastAssistantTextMatching(entries, blockToFallbackText) ?? undefined;
}

function isWaylandSession(env = process.env): boolean {
  return Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === "wayland";
}

function isRemoteSession(env = process.env): boolean {
  return Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.MOSH_CONNECTION);
}

export async function copyToClipboard(text: string, options: {
  signal?: AbortSignal;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  spawn?: typeof spawn;
  output?: Pick<NodeJS.WriteStream, "write">;
  timeoutMs?: number;
  /** The clock the time limit is counted by: a test gives its own, as it moves the timers by hand. */
  now?: () => number;
} = {}): Promise<void> {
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
  const cancelled = () => { if (signal?.aborted) throw new Error("Clipboard copy cancelled"); };
  let copied = false;
  for (const [command, args] of commands) {
    cancelled();
    if (remaining() === 0) break;
    try {
      await new Promise<void>((resolve, reject) => {
        const child = (options.spawn ?? spawn)(command, args, { stdio: ["pipe", "ignore", "ignore"], env });
        let failure: Error | undefined;
        let finishedInput = false;
        const abort = () => stop(new Error("Clipboard copy cancelled"));
        const stop = (error: Error) => {
          failure ??= error;
          // Only this operation's process is owned here. SIGKILL also settles
          // backends which ignore SIGTERM; close remains the completion event.
          child.kill("SIGKILL");
        };
        const timer = setTimeout(() => { expired = true; stop(new Error("Clipboard copy timed out")); }, remaining());
        let stopListening = () => {};
        const cleanup = () => { clearTimeout(timer); stopListening(); };
        child.once("error", error => { failure ??= error; });
        child.stdin?.once("error", error => stop(error));
        child.stdin?.once("finish", () => { finishedInput = true; });
        child.once("close", code => {
          cleanup();
          if (failure || code !== 0 || !finishedInput || signal?.aborted) reject(failure ?? new Error("Clipboard backend failed"));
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
  if (isRemoteSession(env) || !copied) {
    const encoded = Buffer.from(text).toString("base64");
    if (encoded.length <= MAX_OSC52_ENCODED_LENGTH && remaining() > 0) {
      try {
        await new Promise<void>((resolve, reject) => {
          const abort = () => finish(new Error("Clipboard copy cancelled"));
          let settled = false;
          let stopListening = () => {};
          const finish = (error?: Error | null) => {
            if (settled) return;
            settled = true; clearTimeout(timer); stopListening();
            if (error) reject(error); else resolve();
          };
          const timer = setTimeout(() => finish(new Error("Clipboard output timed out")), remaining());
          stopListening = onStop(signal, abort);
          try { (options.output ?? process.stdout).write(`\x1b]52;c;${encoded}\x07`, finish); }
          catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
        });
        copied = true;
      } catch { cancelled(); }
    }
  }
  if (!copied) throw new Error("Failed to copy to clipboard");
}

async function handleCopyShortcut(ctx: ExtensionContext, signal?: AbortSignal): Promise<void> {
  const config = loadConfig();
  const lastAssistantText = getLastAssistantText(ctx.sessionManager.getBranch());

  if (!lastAssistantText) {
    ctx.ui.notify(config.emptyMessage, "warning");
    return;
  }

  try {
    await copyToClipboard(lastAssistantText, { signal });
    if (!signal?.aborted) ctx.ui.notify(config.successMessage, "info");
  } catch {
    if (signal?.aborted) return;
    ctx.ui.notify(words.notCopied, "warning");
  }
}

export default function copyShortcutExtension(pi: ExtensionAPI): void {
  const config = loadConfig();
  let activeCopy: AbortController | undefined;
  let copySettlement = Promise.resolve();
  let closed = false;
  const events = pi as ExtensionAPI & { on?: (event: "session_shutdown", listener: () => Promise<void>) => void };
  const startup = pi as ExtensionAPI & { on?: (event: "session_start", listener: (event: unknown, ctx: ExtensionContext) => void) => void };
  if (config.shortcutWarning) startup.on?.("session_start", (_event, ctx) => ctx.ui.notify(config.shortcutWarning!, "warning"));
  events.on?.("session_shutdown", async () => {
    closed = true;
    activeCopy?.abort();
    await copySettlement;
  });

  pi.registerCommand?.("copy-shortcut", {
    description: words.commandHelp,
    handler: async (args, ctx) => changeShortcut(args, ctx),
  });

  pi.registerShortcut(
    config.shortcut as KeyId,
    {
      description: words.shortcutHelp,
      handler: async ctx => {
        if (closed) return;
        activeCopy?.abort();
        const controller = new AbortController(); activeCopy = controller;
        const work = copySettlement.then(() => controller.signal.aborted ? undefined : handleCopyShortcut(ctx, controller.signal));
        copySettlement = work;
        try { await work; }
        finally { if (activeCopy === controller) activeCopy = undefined; }
      },
    },
  );
}
