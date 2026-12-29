/**
 * A site the sandbox's list does not have, asked about on the spot while the command waits. The
 * package says only which site and port, not which command: an answer holds until no
 * command runs, one that starts later included, for the session, or always. Nobody to ask, strict, or a no already given this turn: no question.
 */
import type { AuditEntry } from "../../src/permissions/audit-log.ts";
import { text } from "./copy.ts";
import { hold } from "../shared/screen.ts";
import { TypingUnknown } from "../shared/typing.ts";
import type { SharedNote } from "../../src/permissions/sandbox/coordinator.ts";

export type SiteAnswer = "once" | "session" | "always" | "no" | "unasked";

interface Dialog { hasUI: boolean; mode?: string; cwd?: string; ui: { select(title: string, options: string[], opts?: { signal?: AbortSignal }): Promise<string | undefined>; custom?: unknown } }

export interface SiteQuestionDependencies {
  context: () => Dialog | undefined;
  /** Whether a question may be shown: not at strict, not after a no this turn. */
  mayAsk: () => boolean;
  /** Waits for the questions before it (the gate's line). `undefined`: the turn was stopped meanwhile. */
  inTurn: <T>(ask: () => Promise<T>) => Promise<T | undefined>;
  record: (entry: Pick<AuditEntry, "outcome" | "by" | "summary" | "answer" | "waited">) => void;
  onDenied: () => void;
  /**
   * The question as the gate's questions are told on Pi's event bus: when it is shown, with its site only, and its
   * screen is this extension's own dialog from when it draws (`own-dialogs.ts`). It is told also while a page of the
   * extension is open, which holds the dialog then.
   */
  asking?: (host: string) => void;
  own?: (context: Dialog) => { context: Dialog; end(): void };
  /** The home folder, so the folder beside the question is written from `~`. */
  home?: string;
  /** What the user typed with a yes or a no, for the model, with the commands running when it was answered. */
  onNote?: (host: string, allowed: boolean, note: string, commands: readonly Running[]) => void;
}

/** A command running in the sandbox, and how a note goes to the session whose call runs it: none for one another copy of this extension started. */
export interface Running { command: string; keep?: (note: SharedNote) => void }

type Answered = "once" | "session" | "always" | "no";

export function createSiteQuestions(dependencies: SiteQuestionDependencies) {
  /** One question per site at a time: connections that come together share it. */
  const open = new Map<string, Promise<SiteAnswer>>();
  async function show(host: string, signal?: AbortSignal, running: () => readonly Running[] = () => []): Promise<SiteAnswer> {
    const context = dependencies.context();
    if (!context?.hasUI || !dependencies.mayAsk()) return "unasked";
    const choices = ["once", "session", "always", "no"] as const;
    const labels = [text.site.once, text.site.session, text.site.always(host), text.site.no];
    let shown: number | undefined;
    // The dialog failed: nobody answered. The site is not reached, the sandbox is not paused,
    // nobody is said to have said no, and the log says an error decided.
    let failed = false;
    let note = "";
    /** In the terminal, drawn as every other question, with the commands that run now. */
    const drawn = async (on: typeof context): Promise<Answered | undefined | "none"> => {
      if (on.mode !== "tui" || typeof on.ui.custom !== "function") return "none";
      try {
        const { showPrompt } = await import("../shared/prompt-view.ts");
        // The commands as they are when it opens, after the questions before it.
        const commands = running();
        const place = context.cwd && dependencies.home && context.cwd.startsWith(`${dependencies.home}/`) ? `~${context.cwd.slice(dependencies.home.length)}` : context.cwd ?? "";
        const picked = await showPrompt<Answered>(on.ui, {
          title: text.site.heading(host), summary: commands.length ? commands.map((item) => item.command).join("\n") : text.site.unknownCommand, why: text.site.why, careful: true, cwd: context.cwd ?? "", place,
          noteHelp: text.site.noteHelp, whyHelp: text.site.whyHelp,
          options: choices.map((choice, index) => ({ choice, label: labels[index]! })),
        }, signal, { escape: text.site.escape });
        if (typeof picked === "object") { note = picked.note; return picked.choice; }
        return picked === undefined ? "none" : picked === "deny-stop" ? "no" : picked === "cancel" ? undefined : picked;
      } catch (error) {
        // Not whether the user types: no dialog opens, and the site is not reached. Nobody was asked, so nothing pauses.
        if (error instanceof TypingUnknown) { shown = undefined; return undefined; }
        return "none";
      }
    };
    const answered = await dependencies.inTurn(async (): Promise<Answered | undefined> => {
      // Answered meanwhile, by a no to another question or the end of the commands.
      if (!dependencies.mayAsk() || signal?.aborted) return undefined;
      shown = Date.now();
      const own = dependencies.own?.(context) ?? { context, end: () => undefined };
      try { dependencies.asking?.(host); } catch { /* a listener's failure is not ours */ }
      // In the extension's one view, over a page that is open (`screen.ts`).
      const screen = hold(own.context);
      try {
        const inTerminal = await drawn(screen.context);
        if (inTerminal !== "none") return inTerminal;
        let picked: string | undefined;
        // A dialog that fails, at once or later: nobody answered.
        try { picked = await screen.context.ui.select(text.site.title(host), labels, signal ? { signal } : undefined); } catch { shown = undefined; failed = true; return undefined; }
        return choices[labels.indexOf(picked ?? "")];
      } finally { screen.end(); own.end(); }
    });
    // Taken away because the commands were done is no answer of the user's; Esc is.
    const asked = shown !== undefined && !signal?.aborted;
    // A no is only an answer to a question that was shown: Esc is one; a turn stopped before it opened is not.
    const answer: SiteAnswer = answered ?? (asked ? "no" : "unasked");
    const allowed = answer === "once" || answer === "session" || answer === "always";
    dependencies.record({ outcome: allowed ? "allow" : "deny", by: asked ? "user" : failed ? "error" : "default", summary: `site ${host}`, ...(asked ? { answer, waited: Date.now() - shown! } : {}) });
    if (answer === "no" && asked) dependencies.onDenied();
    if (note && asked) dependencies.onNote?.(host, allowed, note, running());
    return answer;
  }
  return {
    ask(host: string, signal?: AbortSignal, commands?: () => readonly Running[]): Promise<SiteAnswer> {
      const key = host.toLowerCase();
      const waiting = open.get(key);
      if (waiting) return waiting;
      const asking = show(host, signal, commands).finally(() => open.delete(key));
      open.set(key, asking);
      return asking;
    },
  };
}
