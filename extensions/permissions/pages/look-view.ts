/**
 * The live view of a look at a tool's code: what the model says and reads as it goes, drawn with
 * Pi's own components the way Pi draws its chat. It only shows: closing it leaves the look running. Like the other views,
 * this file may import UI modules; its callers do not.
 */
import { AssistantMessageComponent, DynamicBorder, keyHint, rawKeyHint, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { Container, getKeybindings, Loader, matchesKey, Text, type TUI } from "@earendil-works/pi-tui";
import { text } from "../copy.ts";
import type { LookRound, Transcript } from "../investigate.ts";
import { roomOf } from "../../shared/frame.ts";
import type { CustomUi as Custom, Theme } from "../../shared/terminal.ts";

type Screen = TUI & { terminal?: { rows?: number }; getFocusedComponent?(): unknown };
type CustomUi = Custom<Screen>;

interface LineUi {
  setWidget(key: string, content: ((tui: Screen, theme: Theme) => { render(width: number): readonly string[]; invalidate(): void }) | undefined, options?: { placement?: "aboveEditor" | "belowEditor" }): void;
  onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined): () => void;
}

const words = text.investigation;
const keys = text.page.keys;
const LINE = "permissions-watch";
// Ghostty on a Mac, as most terminals there, does not send option as alt; with Pi's keyboard
// protocol this one is told apart from ctrl+w, which stays the editor's.
const WATCH_KEY = "ctrl+shift+w";

type Event = { type: string; message?: { role?: string; content?: { type: string; id?: string; name?: string; arguments?: unknown }[] }; toolCallId?: string; toolName?: string; args?: unknown; partialResult?: unknown; result?: unknown; isError?: boolean; durationMs?: number };

/** Marks a live view, so the line under the editor knows when one has the focus. */
const VIEW = "permissionsLookView";
/** How to leave each live view open now. */
const open = new Set<() => void>();

/**
 * Leaves the live views, once an answer left nothing to read or decide (their results accepted, the view
 * stayed in the way of the page it was opened from). The page then comes back as when the user leaves the view.
 */
export function closeLooks(): void {
  for (const leave of [...open]) leave();
}

/**
 * Resolves when the user leaves the view: the tool whose look failed and is to be tried again.
 * It shows the whole round, as it grows, with how far it has come, Tab going from one look to the next
 * (started together, the page came back with nothing to watch); `first` is the tool shown first.
 * `over`: opened over a page of /permissions, which stays as it was underneath (the key did nothing
 * there). Such a view does not offer to try again: that asks a question, which would take the place of the page; the
 * page offers it. It is drawn in the extension's one view (`screen.ts`), over a page that is open.
 */
export function showLook(ui: unknown, round: LookRound, over = false, first?: string): Promise<string | undefined> {
  return (ui as CustomUi).custom<string | undefined>((tui, theme, keybindings, done) => {
    const color = (name: string, value: string) => (typeof theme?.fg === "function" ? theme.fg(name, value) : value);
    const bold = (value: string) => (typeof theme?.bold === "function" ? theme.bold(value) : value);
    // The title, what was said, and the keys; put together on the screen's height when drawn.
    const heading = new Text("", 1, 0);
    const hint = new Text("", 1, 0);
    let expanded = false;
    /** The look shown now. */
    let looks = round.looks();
    let at = Math.max(0, looks.findIndex((look) => look.tool === first));
    let transcript = looks[at]!;
    let chat = new Container();
    // As Pi's chat does: one component for the message being written, one for each call of a tool.
    let streaming: AssistantMessageComponent | undefined;
    let pending = new Map<string, ToolExecutionComponent>();
    // Every call drawn, so that ctrl+o opens and closes their output as in Pi's chat.
    let calls: ToolExecutionComponent[] = [];
    const tool = (id: string, name: string, args: unknown) => {
      let component = pending.get(id);
      if (!component) {
        component = new ToolExecutionComponent(name, id, args, {}, transcript.definitions[name], tui, transcript.cwd);
        component.setExpanded(expanded);
        chat.addChild(component);
        pending.set(id, component);
        calls.push(component);
      }
      return component;
    };
    const apply = (raw: unknown) => {
      const event = raw as Event;
      if (event.type === "message_start" || event.type === "message_update" || event.type === "message_end") {
        if (!streaming) { streaming = new AssistantMessageComponent(); chat.addChild(streaming); }
        // How the look failed, in the words of its title. What the model read stays as it read it: this is its record.
        const said = event.message as { errorMessage?: string } | undefined;
        streaming.updateContent((said?.errorMessage ? { ...said, errorMessage: words.reasonAlone(words.why(said.errorMessage)) } : said) as never, event.type !== "message_end");
        for (const part of event.message?.content ?? []) if (part.type === "toolCall" && part.id && part.name) tool(part.id, part.name, part.arguments).updateArgs(part.arguments);
        if (event.type === "message_end") { for (const component of pending.values()) component.setArgsComplete(); streaming = undefined; }
      } else if (event.type === "tool_execution_start" && event.toolCallId && event.toolName) tool(event.toolCallId, event.toolName, event.args).markExecutionStarted();
      else if (event.type === "tool_execution_update" && event.toolCallId) pending.get(event.toolCallId)?.updateResult({ ...(event.partialResult as object), isError: false } as never, true);
      else if (event.type === "tool_execution_end" && event.toolCallId) {
        pending.get(event.toolCallId)?.updateResult({ ...(event.result as object), isError: event.isError === true, durationMs: event.durationMs } as never);
        pending.delete(event.toolCallId);
      }
    };
    // How it ended: a failure in the error color, anything else as the title (color by weight);
    // with several, which one of them this is, and how far the round has come.
    const title = () => {
      const reading = transcript.state === "reading";
      const said = reading ? color("accent", bold(words.watchTitle(transcript.tool, transcript.model))) : color(transcript.state === "failed" ? "error" : "accent", bold(transcript.ended ?? ""));
      const count = (state: Transcript["state"]) => looks.filter((look) => look.state === state).length;
      const several = looks.length > 1;
      const lines = [several ? `${said}  ${color("dim", words.watchOf(at + 1, looks.length))}` : said];
      if (several) lines.push(color("dim", words.watchCounts({ done: count("done"), reading: count("reading"), failed: count("failed"), stopped: count("stopped") })));
      // No window comes after such a look, so this says where its result is.
      if (transcript.fromToolSets && transcript.state === "done") lines.push(color("dim", words.watchOnRow));
      heading.setText(lines.join("\n"));
    };
    /** How many lines up from the end the view is; 0 follows what comes in. */
    let back = 0;
    /** How many lines of what was said the view shows, as last drawn; a page up or down moves by that, less one kept in view. */
    let shown = 1;
    const room = () => roomOf(tui);
    /** Shown until the first thing comes back. */
    const waiting = new Loader(tui as never, (line) => color("accent", line), (line) => color("muted", line), words.waiting);
    waiting.stop();
    let spinning = false;
    let stop: () => void = () => {};
    /** Shows the look at `index`, drawn from what it said so far, then as it goes on. */
    const load = (index: number) => {
      stop();
      at = index;
      transcript = looks[at]!;
      chat = new Container();
      streaming = undefined;
      pending = new Map();
      calls = [];
      back = 0;
      for (const event of transcript.events) apply(event);
      title();
      // A look that has ended sends nothing more: its view does not listen, so one Pi never closed holds nothing.
      stop = transcript.state === "reading" ? transcript.subscribe((event) => { if (event) apply(event); title(); tui.requestRender(); }) : () => {};
    };
    load(at);
    // The round as it is now: another batch joins it, a tool read again is a new look, and every look that ends counts.
    const stopRound = round.watch(() => {
      looks = round.looks();
      if (!looks.length) return;
      const now = looks.indexOf(transcript);
      if (now === -1) load(Math.max(0, looks.findIndex((look) => look.tool === transcript.tool)));
      else { at = now; title(); }
      tui.requestRender();
    });
    const leave = (again?: string) => { open.delete(close); stop(); stopRound(); waiting.stop(); done(again); };
    const close = () => leave();
    open.add(close);
    return {
      [VIEW]: true,
      render: (width: number) => {
        hint.setText([rawKeyHint("↑↓", keys.scroll), ...(looks.length > 1 ? [rawKeyHint("tab", words.watchNext)] : []), ...(calls.length ? [keyHint("app.tools.expand", words.wholeOutput)] : []), ...(transcript.state === "failed" && !over ? [keyHint("tui.select.confirm", words.tryAgain)] : []), keyHint("tui.select.cancel", keys.back)].join("  "));
        const border = new DynamicBorder().render(width);
        const quiet = transcript.state === "reading" && !chat.render(width).length;
        if (quiet !== spinning) { spinning = quiet; if (quiet) waiting.start(); else waiting.stop(); }
        const [titled, said, keyLine] = [heading.render(width), quiet ? waiting.render(width).slice(1) : chat.render(width), hint.render(width)];
        const rows = room();
        // The title and the keys around what was said; on a short screen the blank lines and borders go first, then
        // the keys and all but the first line of the title, so that what was said always has a line.
        let top: readonly string[] = [...border, "", ...titled, ""];
        let bottom: readonly string[] = ["", ...keyLine, "", ...border];
        if (top.length + bottom.length + 1 > rows) { top = titled; bottom = keyLine; }
        if (top.length + bottom.length + 1 > rows) { top = titled.slice(0, 1); bottom = rows >= 3 ? keyLine.slice(0, 1) : []; }
        const size = Math.max(1, rows - top.length - bottom.length);
        shown = size;
        if (said.length <= size) { back = 0; return [...top, ...said, ...bottom]; }
        // The end of what was said, or as far back as the user went.
        back = Math.max(0, Math.min(back, said.length - size));
        const end = said.length - back;
        return [...top, ...said.slice(end - size, end), ...bottom];
      },
      invalidate: () => { heading.invalidate(); chat.invalidate(); hint.invalidate(); },
      dispose: () => { stopRound(); waiting.stop(); },
      /** The wheel moves through what was said. */
      handleMouse(event: { type: string; wheelDelta?: number }) {
        if (event.type !== "wheel" || !event.wheelDelta) return undefined;
        back = Math.max(0, back + (event.wheelDelta < 0 ? 1 : -1));
        return { handled: true, render: true };
      },
      handleInput(data: string) {
        const bindings = getKeybindings();
        if (bindings.matches(data, "tui.select.cancel")) return leave();
        if (transcript.state === "failed" && !over && bindings.matches(data, "tui.select.confirm")) return leave(transcript.tool);
        // The next look, or with Shift the one before.
        if (looks.length > 1 && (matchesKey(data, "tab") || matchesKey(data, "shift+tab"))) {
          load((at + (matchesKey(data, "tab") ? 1 : looks.length - 1)) % looks.length);
          tui.requestRender();
          return;
        }
        // Pi's key for a tool's whole output, as its rows say.
        if (keybindings?.matches ? keybindings.matches(data, "app.tools.expand") : matchesKey(data, "ctrl+o")) {
          expanded = !expanded;
          for (const call of calls) call.setExpanded(expanded);
          tui.requestRender();
          return;
        }
        if (bindings.matches(data, "tui.select.up")) back += 1;
        else if (bindings.matches(data, "tui.select.down")) back = Math.max(0, back - 1);
        else if (bindings.matches(data, "tui.select.pageUp")) back += Math.max(1, shown - 1);
        else if (bindings.matches(data, "tui.select.pageDown")) back = Math.max(0, back - Math.max(1, shown - 1));
        else return;
        tui.requestRender();
      },
    };
  });
}

/**
 * The line under Pi's editor and the key it names: while looks read, the way to watch them; once
 * they have all ended with results, the way to decide about them. It does not show while a live view
 * has the focus, and the key works wherever it is pressed: at the editor in its place, anywhere else, such as a page of
 * /permissions, over it. Pi is given no shortcut: the key is taken only while the line shows. Returns how to set what the
 * line says; nothing takes it away.
 */
export function watchLine(ui: unknown, pressed: (over: boolean) => void): (said: string | undefined) => void {
  const pi = ui as LineUi;
  let screen: Screen | undefined;
  let stop: (() => void) | undefined;
  // Asked when drawn and when the key comes, not counted: a view Pi closes without a word leaves nothing behind.
  // In the extension's one view (`screen.ts`), what it shows on top.
  const watching = () => { const focused = screen?.getFocusedComponent?.() as { showing?(): unknown } | null | undefined; return ((focused?.showing?.() ?? focused) as Record<string, unknown> | null | undefined)?.[VIEW] === true; };
  return (said) => {
    if (!said) { pi.setWidget(LINE, undefined); stop?.(); stop = undefined; return; }
    pi.setWidget(LINE, (tui) => {
      screen = tui;
      const line = new Text(rawKeyHint(WATCH_KEY, said), 1, 0);
      return { render: (width: number) => (watching() ? [] : line.render(width)), invalidate: () => line.invalidate() };
    }, { placement: "belowEditor" });
    stop ??= pi.onTerminalInput((data) => {
      if (!matchesKey(data, WATCH_KEY) || watching()) return undefined;
      // Pi's editor is the one that holds text to get and set; anything else on the screen gets the view over it.
      const focused = screen?.getFocusedComponent?.() as { getText?: unknown; setText?: unknown } | null | undefined;
      pressed(!(typeof focused?.getText === "function" && typeof focused.setText === "function"));
      return { consume: true };
    });
  };
}
