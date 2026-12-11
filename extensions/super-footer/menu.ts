/**
 * The pages of `/super-footer`, in the shared list. Only what the browser
 * page does not do, or cannot do over SSH, is here: the presets and Custom (Enter puts one in
 * use), Open in browser, the font, the user's commands and the check. Layout, modules, looks, colors, effects and
 * formats are changed in the browser. Each change is saved at once and the page stays: the
 * preview under the title and the footer under the page are drawn again with it. Loaded only when it opens.
 */
import { dialogs, type DialogContext, type Option } from "../shared/dialog.ts";
import { hold } from "../shared/screen.ts";
import type { Words } from "./copy.ts";
import { PRESET_NAMES, type PresetName, type ProfileName, startCustom, use } from "./presets.ts";
import type { GlyphChoice, Saved, Settings } from "./settings.ts";
import type { Mode } from "./allowed.ts";
import { type CommandState, spoken } from "./extras.ts";

const nothingKept = { fresh: async () => undefined, seen: () => undefined };

type Notify = (text: string, level: "info" | "warning") => void;

export interface MenuInput {
  readonly words: Words;
  /** The footer for the settings in use, from sample data, for the page's width: shown under each page's title. */
  readonly preview?: (width: number) => readonly string[];
  readonly file: string;
  /** Reads the file again, as every read of the extension does, and gives the settings in use. */
  readonly read: () => { readonly settings: Settings; readonly problem: string | undefined };
  /** Saves a change to the file (`SettingsStore.save`) and draws the footer with it. */
  readonly save: (change: (document: Record<string, unknown>) => void) => Saved;
  /** The lines of the check, as they are now. */
  readonly check: () => readonly string[];
  /** The user's own commands, and the user's yes or no for one. Throws when it cannot be saved. */
  readonly commands: () => readonly CommandState[];
  readonly allow: (cmd: readonly string[], yes: boolean, notify?: Notify) => void;
  /** Whether a new command waits for a yes, kept with the allowed commands, not in the settings. */
  readonly mode: () => Mode;
  readonly setMode: (mode: Mode, notify?: Notify) => void;
  readonly allowedFile: string;
  /** Whether the guess for `glyphs: "auto"` found Nerd Font characters (`glyphs.ts`). */
  readonly nerdFound?: boolean;
  /** The settings page in the browser; not given over SSH. */
  readonly openWeb?: (notify?: Notify) => Promise<void>;
}

const GLYPH_CHOICES: readonly GlyphChoice[] = ["auto", "nerd", "unicode"];

/** The value after `value` in `values`, from the first again after the last. */
const next = <T>(values: readonly T[], value: T): T => values[(values.indexOf(value) + 1) % values.length]!;

export async function openMenu(context: DialogContext, input: MenuInput): Promise<void> {
  const { words } = input;
  const say = words.menu;
  const screen = hold(context as never) as unknown as { context: DialogContext; end(): void };
  try {
    const ui = dialogs(screen.context, nothingKept);
    const saving = (change: (document: Record<string, unknown>) => void): boolean => {
      const saved = input.save(change);
      if (!saved.ok) screen.context.ui.notify(say.notSaved(input.file, saved.why), "warning");
      return saved.ok;
    };
    /** How Custom starts: from a preset as it is now, or from nothing. Resolves to whether it started. */
    const startPage = async (): Promise<boolean> => Boolean(await ui.ask(() => ({
      title: say.startTitle,
      ...(input.preview ? { header: input.preview } : {}),
      items: [
        ...PRESET_NAMES.map((name): Option => ({ id: name, label: say.startFrom(say.presets[name].label).label, description: say.startFrom(say.presets[name].label).help, act: () => { saving((document) => startCustom(document, name)); } })),
        { id: "empty", label: say.startEmpty.label, description: say.startEmpty.help, act: () => { saving((document) => startCustom(document, undefined)); } },
      ],
    })));
    /** Puts one in use; Custom, the first time, starts first. The page stays: everything else is changed in the browser. */
    const open = async (name: ProfileName) => {
      if (name === "custom" && !input.read().settings.customStarted) await startPage();
      else saving((document) => use(document, name));
    };
    const notSaved = () => screen.context.ui.notify(say.allowNotSaved(input.allowedFile), "warning");
    /** What the footer says about a change made here is said in this page. */
    const told: Notify = (text, level) => screen.context.ui.notify(text, level);
    const commandsPage = () => ui.list(() => {
      const ask = input.mode() === "ask";
      return {
        title: say.commandsTitle,
        items: [
          { id: "ask-first", label: say.askFirst.label, onOff: true, value: ask ? words.on : words.off, description: say.askFirst.help, act: () => { try { input.setMode(ask ? "notify" : "ask", told); } catch { notSaved(); } } },
          ...input.commands().map((command, place): Option => ({
            id: command.name, label: `custom.${command.name}`, toggle: command.allowed, description: say.commandHelp(spoken(command.cmd), command.every),
            ...(place === 0 ? { group: say.allowedGroup } : {}),
            act: () => { try { input.allow(command.cmd, !command.allowed, told); } catch { notSaved(); } },
          })),
        ],
      };
    });
    const checkPage = () => ui.list(() => ({ title: words.check.title, items: input.check().filter((line) => line.trim()).map((label, index) => ({ id: `line-${index}`, label })) }));

    await ui.list(() => {
      const { settings, problem } = input.read();
      const choice = (name: ProfileName, label: string, help: string, group?: string): Option => ({
        id: name, label, ...(settings.use === name ? { value: say.inUse } : {}), description: help, ...(group ? { group } : {}), act: async () => { await open(name); },
      });
      const rows: Option[] = [
        ...PRESET_NAMES.map((name: PresetName, at) => choice(name, say.presets[name].label, say.presets[name].help, at === 0 ? say.presetsGroup : undefined)),
        choice("custom", say.customRow.label, say.customRow.help),
        ...(input.openWeb ? [{ id: "web", group: say.everyGroup, label: words.web.row.label, description: words.web.row.help, act: async () => { await input.openWeb!(told); } } satisfies Option] : []),
        // Auto, on, off: auto guesses from the terminal and the fonts installed.
        { id: "glyphs", ...(input.openWeb ? {} : { group: say.everyGroup }), label: say.nerdFont.label, value: settings.glyphs === "auto" ? say.nerdFont.auto(input.nerdFound ? words.on : words.off) : settings.glyphs === "nerd" ? words.on : words.off, description: say.nerdFont.help, act: () => { saving((document) => { document.glyphs = next(GLYPH_CHOICES, settings.glyphs); }); } },
        ...(input.commands().length ? [{ id: "commands", label: say.commands.label, value: say.commands.allowed(input.commands().filter((command) => command.allowed).length, input.commands().length), description: say.commands.help, opens: true, act: async () => { await commandsPage(); } } satisfies Option] : []),
        { id: "check", label: say.check.label, description: say.check.help, opens: true, act: async () => { await checkPage(); } },
      ];
      return { title: say.title, ...(input.preview ? { header: input.preview } : {}), cursor: settings.use, items: [...(problem ? [{ id: "not-used", label: say.notUsed(input.file, problem) }] : []), ...rows] };
    }, { main: true });
  } finally {
    screen.end();
  }
}
