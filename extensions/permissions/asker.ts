/**
 * The person at the keyboard as a responder. In the terminal UI it shows the compact prompt; where
 * that is unavailable, or its module fails to load, it falls back to Pi's own select dialog.
 */
import { open } from "node:fs/promises";

import { text } from "./copy.ts";
import { DECIDING_KEY as THINKING_STATUS } from "./manifest.ts";
import { TypingUnknown } from "../shared/typing.ts";
import type { Answer, AskRequest, GateContext, Responder } from "./gate.ts";

interface DialogUi {
  select(title: string, options: string[], opts?: { signal?: AbortSignal }): Promise<string | undefined>;
  input?(title: string, placeholder?: string, opts?: { signal?: AbortSignal }): Promise<string | undefined>;
  custom?: unknown;
  setStatus?(key: string, text: string | undefined): void;
}

type PromptView = typeof import("../shared/prompt-view.ts");

/** How much of a script is shown: its first lines, read from its first few kilobytes. */
const HEAD_LINES = 20;
async function scriptHead(path: string): Promise<string[] | undefined> {
  try {
    const file = await open(path, "r");
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0);
      const lines = buffer.subarray(0, bytesRead).toString("utf8").split(/\r?\n/);
      // A binary file is not shown.
      if (lines.some((line) => line.includes("\u0000"))) return undefined;
      const head = lines.slice(0, HEAD_LINES);
      while (head.length && !head.at(-1)!.trim()) head.pop();
      return head.map((line) => `  ${line}`);
    } finally { await file.close(); }
  } catch { return undefined; }
}

/**
 * How long Approve for me may take before the user sees that it is deciding: a usual answer shows nothing, so
 * nothing flashes. Real answers took 0.3 to 1.03 seconds (five measured); the box shows when the model is slower
 * than that, which is mostly a network or service problem.
 */
export const THINKING_DELAY = 2000;

/**
 * What the user sees while Approve for me decides, in the call's turn: in the terminal, in the place of the
 * question, with Esc to answer it yourself; in RPC, where no view can be drawn, a line on the status bar. Returns what
 * closes it.
 */
export function createThinking(model: () => string, load: () => Promise<PromptView> = () => import("../shared/prompt-view.ts"), delay = THINKING_DELAY) {
  return (request: AskRequest, context: GateContext, answerMyself: () => void): (() => void) | undefined => {
    const ui = context.ui as DialogUi | undefined;
    if (!context.hasUI || !ui) return undefined;
    const first = (request.whole ?? request.summary).split("\n")[0]!;
    const what = first.length > 70 ? `${first.slice(0, 69)}…` : first;
    let closed = false;
    let closeView: (() => void) | undefined;
    if (context.mode === "tui" && typeof ui.custom === "function") {
      const timer = setTimeout(() => {
        void load().then((view) => {
          if (closed) return;
          view.showThinking(ui, request.title, request.place ?? request.cwd, text.delegate.thinking(model(), what), text.delegate.thinkingKeys, answerMyself, (close) => { closeView = close; if (closed) close(); });
        }).catch(() => undefined);
      }, delay);
      return () => { closed = true; clearTimeout(timer); closeView?.(); };
    }
    if (typeof ui.setStatus !== "function") return undefined;
    ui.setStatus(THINKING_STATUS, text.delegate.thinkingStatus(what));
    return () => { try { ui.setStatus?.(THINKING_STATUS, undefined); } catch { /* the status bar is gone */ } };
  };
}

/** `load` is a seam for the test that makes the UI module fail. */
export function createAsker(load: () => Promise<PromptView> = () => import("../shared/prompt-view.ts")): Responder {
  return async (asked: AskRequest, context: GateContext): Promise<Answer | undefined> => {
    let request = asked;
    const ui = context.ui as DialogUi | undefined;
    if (!context.hasUI || !ui) return undefined;
    // In a plain dialog, a note for the model with the answer; an empty one is the plain answer. The box names the
    // call, and Esc leaves it for the question again; `undefined` then.
    const first = (request.whole ?? request.summary).split("\n")[0]!;
    const what = first.length > 70 ? `${first.slice(0, 69)}…` : first !== (request.whole ?? request.summary) ? `${first} …` : first;
    const withNote = async (choice: "once" | "deny"): Promise<Answer | undefined> => {
      const typed = await ui.input?.(choice === "once" ? text.prompt.noteTitle(what, request.noteHelp) : text.prompt.whyTitle(what), undefined, { signal: context.signal }).catch(() => undefined);
      if (typed === undefined) return context.signal?.aborted ? { choice: "cancel", by: "user" } : ui.input ? undefined : { choice: "deny", by: "user" };
      const note = typed.trim();
      return { choice, by: "user", ...(note ? { note } : {}) };
    };
    if (context.mode === "tui" && typeof ui.custom === "function") {
      try {
        const view = await load();
        // The script a command runs: its first lines, in the question; read here, on this computer, never sent.
        const head = request.script ? await scriptHead(request.script.path) : undefined;
        if (head) request = { ...request, readMore: [text.prompt.scriptHead(request.script!.shown), ...head] };
        const picked = await view.showPrompt(ui, request, context.signal);
        if (typeof picked === "object") return { ...picked, by: "user" };
        if (picked !== undefined) return { choice: picked, by: "user" };
      } catch (error) {
        // Not whether the user types: no dialog may open now.
        if (error instanceof TypingUnknown) throw error;
        /* the prompt view is unavailable: the plain dialog below still works */
      }
    }
    const remember = [...(request.remember?.length ? ["", request.rememberTitle ?? "", ...request.remember.map((line) => `  - ${line}`)] : []), ...(request.scripts ? ["", request.scripts.title, ...request.scripts.lines.map((line) => `  - ${line}`)] : [])];
    const heading = [request.title, "", request.whole ?? request.summary, "", ...(request.warning ? [request.warning] : []), ...(request.said ? [request.said] : []), `${request.why}  (${request.place ?? request.cwd})`, ...(request.overruled ? [request.overruled] : []), ...(request.habit ? [request.habit] : []), ...remember].join("\n");
    // Where no key but Enter answers, what the terminal UI has on keys are the last options.
    const extra = [...(ui.input && request.options.some((option) => option.choice === "once") ? [text.prompt.noteOption] : []), text.prompt.sayWhyOption, ...(request.options.some((option) => option.choice === "deny-stop") ? [] : [text.prompt.stopOption])];
    for (;;) {
      const picked = await ui.select(heading, [...request.options.map((option) => option.label), ...extra], { signal: context.signal });
      if (picked === text.prompt.noteOption) { const answer = await withNote("once"); if (answer) return answer; continue; }
      if (picked === text.prompt.sayWhyOption) { const answer = await withNote("deny"); if (answer) return answer; continue; }
      if (picked === text.prompt.stopOption) return { choice: "deny-stop", by: "user" };
      const option = request.options.find((item) => item.label === picked);
      return { choice: option ? option.choice : "cancel", by: "user" };
    }
  };
}
