/**
 * The compact prompt, built from Pi's own components. Any extension can ask with it. The permission
 * gate works without it.
 *
 * It fits the screen as every view does (`frame.ts`): the title, the options and the keys stay, and what the
 * question says between them scrolls, with Pi's page keys or the wheel.
 */
import { DynamicBorder, getSelectListTheme, keyHint, keyText, rawKeyHint } from "@earendil-works/pi-coding-agent";
import { CancellableLoader, Container, decodeKittyPrintable, Input, matchesKey, SelectList, Spacer, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { words } from "./copy.ts";
import type { QuestionCategory } from "./terminal.ts";
import { frame, roomOf } from "./frame.ts";
import { onStop } from "./stop.ts";
import { holdKeys, untilQuiet } from "./typing.ts";

interface Keys { matches?(data: string, name: string): boolean }
interface CustomUi {
  custom<T>(factory: (tui: { requestRender(): void; terminal?: { rows?: number } }, theme: { fg(color: string, text: string): string; bold(text: string): string }, keybindings: Keys | undefined, done: (result: T) => void) => unknown, options?: unknown): Promise<T>;
}

/** A folder that does not fit keeps its end, which tells folders apart. */
const keepEnd = (value: string, width: number) => (visibleWidth(value) <= width ? value : `…${value.slice(value.length - Math.max(1, width - 1))}`);

/** What the prompt draws: a question of the gate, or another drawn the same way, such as a site the sandbox asks about. */
export interface PromptRequest<T extends string = string> {
  title: string;
  /** What is decided about, shortened if it must be, and in full when it was. */
  summary: string;
  whole?: string;
  /** Inputs, one line each; `whole` then holds them in full. */
  details?: string[];
  why: string;
  /** What allowing it means beyond the usual. */
  warning?: string;
  said?: string;
  /** When the note with a yes is read, if not once the call has run. */
  noteHelp?: string;
  /** What a no does, if not that the call does not run. */
  whyHelp?: string;
  /** Shown after the reason, as it is: an allow rule of the user's held for the command, and the reason still asks. */
  overruled?: string;
  habit?: string;
  remember?: string[];
  rememberTitle?: string;
  scripts?: { title: string; lines: string[] };
  /** One key must not answer it: it goes past the usual guards. */
  careful?: true;
  parent?: string;
  /** The folder as the user reads it, from `~`; else `cwd`. */
  place?: string;
  cwd: string;
  readMore?: string[];
  category?: QuestionCategory;
  /** `bash` shows the command with the mark of Pi's own bash row. */
  tool?: string;
  options: { choice: T; label: string }[];
}
/** What Esc means, besides the options. */
export interface PromptKeys { escape?: string }
/** An answer with what the user typed for the model. */
export interface Noted<T extends string = string> { choice: T; note: string }
export type Picked<T extends string> = T | Noted<T> | "deny-stop" | "cancel" | undefined;

/**
 * Resolves to the chosen option, the option with its note when Tab opened the text box and something
 * was typed, `"deny-stop"` for Esc, `"cancel"` when the call
 * was aborted, or `undefined` when the prompt could not be shown. It opens once the user has stopped typing, and
 * throws `TypingUnknown` when that cannot be told.
 */
export function showPrompt<T extends string = string>(ui: unknown, request: PromptRequest<T>, signal?: AbortSignal, promptKeys: PromptKeys = {}): Promise<Picked<T>> {
  let waiting: Promise<void> | undefined;
  try { waiting = untilQuiet(ui, signal); } catch (error) { return Promise.reject(error); }
  // Opened at once when nobody is typing, as it always was; else once they stopped.
  return waiting ? waiting.then(() => (signal?.aborted ? "cancel" as const : opened(ui, request, signal, promptKeys))) : opened(ui, request, signal, promptKeys);
}

function opened<T extends string>(ui: unknown, request: PromptRequest<T>, signal: AbortSignal | undefined, promptKeys: PromptKeys): Promise<Picked<T>> {
  // Its keys are its answer, not typing.
  const answering = holdKeys(ui);
  const shown = (ui as CustomUi).custom<Picked<T>>((tui, theme, keybindings, close) => {
    // Answered, it stops listening for a stop, as a list does.
    let listening = () => undefined as void;
    const done = (result: Picked<T>) => { listening(); answering(); close(result); };
    const danger = request.category === "dangerous";
    // A digit answers at once, so it gives only what lasts for this call: a question can come up while the user types.
    // Never on a dangerous command.
    // Nor where one key goes past the usual guards: a file that controls what runs later, a run outside the sandbox,
    // a site question whose no pauses the sandbox.
    const guarded = danger || request.category === "config" || request.careful === true;
    const allow = guarded ? undefined : request.options.find((option) => option.choice === "once");
    const refuse = guarded ? undefined : request.options.find((option) => option.choice === "deny" || option.choice === "no");
    const digits = allow && refuse ? [allow, refuse] : [];
    const numbered = digits.length > 0;
    const border = (line: string) => theme.fg(danger ? "error" : "border", line);
    const list = new SelectList(request.options.map((option) => ({ value: option.choice, label: numbered ? `${digits.includes(option) ? digits.indexOf(option) + 1 : " "}  ${option.label}` : option.label })), request.options.length, getSelectListTheme());
    list.onSelect = (item) => done(item.value as T);
    // Esc stops the turn, as it does in Pi: a "no" hands control back.
    list.onCancel = () => done("deny-stop");
    listening = onStop(signal, () => done("cancel"));
    // A note goes with an answer for this call alone, the chosen option's; the options that last longer take none.
    // A site's no is its Deny.
    const noteFor = () => { const choice = list.getSelectedItem()?.value; return choice === "once" || choice === "deny" || choice === "no" ? choice : undefined; };
    const refusing = (choice: string | undefined) => choice === "deny" || choice === "no";
    let noting = false;
    // One box for both answers: what was typed stays when Esc goes back to the options.
    const input = new Input();
    input.onEscape = () => { noting = false; };
    input.onSubmit = (value) => {
      const choice = noteFor() as T | undefined;
      if (!choice) return;
      const note = value.trim();
      done(note ? { choice, note } : choice);
    };

    const place = request.place ?? request.cwd;
    // The folder beside the title when both fit on the line, else on its own line below it: never broken in the middle.
    const heading = (width: number): string[] => {
      const name = theme.bold(theme.fg(danger ? "error" : "accent", request.title));
      if (visibleWidth(request.title) + 2 + visibleWidth(place) <= width - 2) return [` ${name}  ${theme.fg("muted", place)}`];
      return [...new Text(name, 1, 0).render(width), ` ${theme.fg("muted", words.prompt.inFolder(keepEnd(place, Math.max(1, width - 2 - visibleWidth(words.prompt.inFolder("")))))) }`];
    };
    const body = new Container();
    // A tool's title names it, so its inputs follow alone; a command stands out by the mark of Pi's own bash row.
    const command = request.whole ?? request.summary;
    const shown = request.details ? command.split("\n").slice(1).join("\n") : request.tool === "bash" ? `${theme.bold("$")} ${command}` : command;
    if (shown) body.addChild(new Text(shown, 1, 0));
    if (request.parent) body.addChild(new Text(theme.fg("dim", words.prompt.fromScript), 1, 0));
    if (shown || request.parent) body.addChild(new Spacer(1));
    // Color by weight, sparingly: what allowing it means beyond the usual in the warning color,
    // the reason muted, how often it was allowed before dim.
    if (request.warning) { body.addChild(new Text(theme.fg("warning", request.warning), 1, 0)); body.addChild(new Spacer(1)); }
    if (request.said) body.addChild(new Text(request.said, 1, 0));
    body.addChild(new Text(theme.fg("muted", request.why), 1, 0));
    if (request.overruled) body.addChild(new Text(theme.fg("muted", request.overruled), 1, 0));
    if (request.habit) body.addChild(new Text(theme.fg("dim", request.habit), 1, 0));
    if (request.remember?.length) {
      body.addChild(new Spacer(1));
      body.addChild(new Text(theme.fg("muted", request.rememberTitle ?? words.prompt.covers([])), 1, 0));
      for (const line of request.remember) body.addChild(new Text(line, 3, 0));
    }
    if (request.scripts) {
      body.addChild(new Spacer(1));
      body.addChild(new Text(theme.fg("muted", request.scripts.title), 1, 0));
      for (const line of request.scripts.lines) body.addChild(new Text(line, 3, 0));
    }
    if (request.readMore?.length) {
      body.addChild(new Spacer(1));
      body.addChild(new Text(theme.fg("muted", request.readMore[0]!), 1, 0));
      body.addChild(new Text(request.readMore.slice(1).join("\n"), 1, 0));
    }
    const pressed = (data: string, name: string, key: "up" | "down" | "pageUp" | "pageDown") => (keybindings?.matches ? keybindings.matches(data, name) : matchesKey(data, key));
    let offset = 0;
    let inView = 1;
    let scrolling = false;
    const keys = new Text("", 1, 0);
    const draw = (width: number, room: number) => {
      let headed = heading(width);
      const top = () => [...new DynamicBorder(border).render(width), "", ...headed, ""];
      const middle = body.render(width);
      const said = (more: boolean) => {
        const choice = noteFor();
        const hints = noting
          ? [keyHint("tui.input.submit", refusing(choice) ? words.prompt.deny : words.prompt.allow), ...(more ? [keyHint("tui.select.pageDown", words.prompt.scroll)] : []), keyHint("tui.select.cancel", words.prompt.back)]
          : [numbered ? rawKeyHint(`${keyText("tui.select.confirm")}/1/2`, words.prompt.choose) : keyHint("tui.select.confirm", words.prompt.choose), ...(more ? [keyHint("tui.select.pageDown", words.prompt.scroll)] : []), ...(choice ? [rawKeyHint("tab", refusing(choice) ? words.prompt.sayWhy : words.prompt.addNote)] : []), keyHint("tui.select.cancel", promptKeys.escape ?? words.prompt.stop)];
        keys.setText(hints.join("  "));
        input.focused = view.focused;
        // The text box, and under it what becomes of the call and when Pi reads the note.
        const help = ` ${theme.fg("muted", refusing(choice) ? request.whyHelp ?? words.prompt.whyHelp : request.noteHelp ?? words.prompt.noteHelp)}`;
        const field = noting ? ["", ...input.render(width - 1).map((line) => ` ${line}`), ...(tight ? [truncateToWidth(help, width)] : new Text(help.trimStart(), 1, 0).render(width))] : [];
        return ["", ...(listed ? list.render(width - 1).map((line) => ` ${line}`) : []), ...field, "", ...keys.render(width).slice(0, tight ? 1 : undefined).map((line) => (tight ? truncateToWidth(line, width) : line)), "", ...new DynamicBorder(border).render(width)];
      };
      // On a short screen the options give way first, a few at a time around the chosen one, so that the title and the
      // command stay: what is answered is always in view.
      const solid = (lines: readonly string[]) => lines.filter((line) => line.trim() !== "" && !/^(\x1b\[[0-9;]*m)*─/.test(line)).length;
      let tight = false;
      let listed = true;
      // Pi's SelectList keeps how many it shows to itself; it reads the field on each draw.
      const shows = list as unknown as { maxVisible: number };
      shows.maxVisible = request.options.length;
      const least = () => solid(headed) + 2 + solid(said(true));
      if (least() > room) tight = true;
      // One fewer than all draws the line that says which is chosen in its place, and saves nothing: two fewer, or none.
      for (;;) {
        if (least() <= room) break;
        const next = shows.maxVisible - (shows.maxVisible === request.options.length ? 2 : 1);
        if (next < 1) break;
        shows.maxVisible = next;
      }
      // Still too tall while a note is typed: the options give way, as the keys say which answer Enter gives.
      if (noting && least() > room) listed = false;
      // Still too tall: the folder beside the title gives way, the title stays.
      if (least() > room) headed = headed.slice(0, 1);
      scrolling = top().length + middle.length + said(false).length > room;
      // Whole once the blank lines give way: no key to scroll.
      if (scrolling && frame(top(), middle, said(false), room, 0, () => "").shown >= middle.length) scrolling = false;
      const fitted = frame(top(), middle, said(scrolling), room, offset, (first, last, total) => ` ${theme.fg("muted", words.page.keys.lines(first, last, total))}`);
      offset = fitted.offset;
      inView = fitted.shown;
      return fitted.lines.slice(-room);
    };
    const scroll = (lines: number) => { offset = Math.max(0, offset + lines); };
    const view = {
      focused: false,
      render: (width: number) => draw(width, roomOf(tui)),
      invalidate: () => { body.invalidate(); keys.invalidate(); list.invalidate(); input.invalidate(); },
      handleMouse(event: { type: string; wheelDelta?: number }) {
        if (event.type !== "wheel" || !event.wheelDelta || !scrolling) return undefined;
        scroll(event.wheelDelta < 0 ? -1 : 1);
        return { handled: true, render: true };
      },
      handleInput: (data: string) => {
        if (noting) {
          if (scrolling && pressed(data, "tui.select.pageUp", "pageUp")) scroll(-Math.max(1, inView - 1));
          else if (scrolling && pressed(data, "tui.select.pageDown", "pageDown")) scroll(Math.max(1, inView - 1));
          else input.handleInput(data);
          tui.requestRender();
          return;
        }
        const typed = decodeKittyPrintable(data) ?? data;
        const digit = typed === "1" || typed === "2" ? digits[Number(typed) - 1] : undefined;
        if (digit) { done(digit.choice); return; }
        if (matchesKey(data, "tab")) { noting = noteFor() !== undefined; tui.requestRender(); return; }
        if (scrolling && pressed(data, "tui.select.pageUp", "pageUp")) scroll(-Math.max(1, inView - 1));
        else if (scrolling && pressed(data, "tui.select.pageDown", "pageDown")) scroll(Math.max(1, inView - 1));
        else list.handleInput(data);
        tui.requestRender();
      },
    };
    return view;
    // Pi tells the terminal (OSC 7501) that it waits for the user only when told so. The title goes out, never the command.
    // Pi 1.4.0 ignores this option; the next release after it reads it.
  }, { blocked: { kind: "permission", message: request.title } });
  // However it ends, also when it could not be shown.
  return Promise.resolve(shown).finally(answering);
}

/**
 * While Approve for me decides: in the place of the question, framed as it is, the model and the call, a spinner
 * and the way to answer instead. `opened` gets what closes it; Esc closes it and calls `onEscape`.
 */
export function showThinking(ui: unknown, title: string, place: string, message: string, keys: string, onEscape: () => void, opened: (close: () => void) => void): void {
  void (ui as CustomUi).custom<undefined>((tui, theme, _keybindings, done) => {
    const border = (line: string) => theme.fg("border", line);
    const loader = new CancellableLoader(tui as never, (line) => theme.fg("accent", line), (line) => theme.fg("muted", line), message);
    loader.onAbort = () => { done(undefined); onEscape(); };
    const container = new Container();
    container.addChild(new DynamicBorder(border));
    container.addChild(new Spacer(1));
    container.addChild(new Text(`${theme.bold(theme.fg("accent", title))}  ${theme.fg("muted", place)}`, 1, 0));
    container.addChild(loader);
    container.addChild(new Spacer(1));
    container.addChild(new Text(keyHint("tui.select.cancel", keys), 1, 0));
    container.addChild(new Spacer(1));
    container.addChild(new DynamicBorder(border));
    opened(() => done(undefined));
    return { render: (width: number) => container.render(width).map((line) => truncateToWidth(line, width)), invalidate: () => container.invalidate(), handleInput: (data: string) => loader.handleInput(data), dispose: () => loader.dispose() };
  }).catch(() => undefined);
}
