/**
 * The tool sets' page: choose one, or change what one holds. Drawn in the extension's one view, by the same dialogs as
 * /permissions. What a look at a tool's code found is shown beside the tool, and never ticks it.
 */
import { CHAT_ONLY_NAME, isPreset, NORMAL, NORMAL_NAME, PURE_PI_NAME, PRESETS, READ_ONLY_NAME, sameChoices, validName, type BashLimit, type ToolSet } from "../../src/toolsets/model.ts";
import type { ToolCodeFinding } from "../shared/capabilities.ts";
import { dialogs, type Acted, type DialogContext, type Option } from "../shared/dialog.ts";
import { changeText, hold } from "../shared/screen.ts";
import { words, type Sandbox } from "./copy.ts";

export interface ToolRow {
  name: string;
  /** Where it comes from, for the groups of the list. `undefined`: Pi's own. */
  source?: string;
  readOnlyHint?: boolean;
  lookable: boolean;
  /** What a look found, also one already decided about in /permissions. */
  look?: { finding?: ToolCodeFinding };
  current?: boolean;
}

export interface PageDependencies {
  sets(): readonly ToolSet[];
  active(): string;
  /** Whether commands run in the sandbox: what the page may say about the internet depends on it. */
  sandboxed(): boolean;
  /** Whether there is a sandbox to speak of here, on or off: not without the extension that has it. */
  hasSandbox(): boolean;
  /** Whether a tool's code can be read here: not without the extension that reads it. */
  canLook(): boolean;
  use(name: string): Acted | Promise<Acted>;
  save(set: ToolSet): Promise<boolean>;
  remove(name: string): Promise<boolean>;
  tools(): Promise<readonly ToolRow[]>;
  /** `page`: the page's own context, so that what the look says shows in the page. */
  look(tools: readonly string[], page: PageContext): Promise<void>;
}

const presetHelp = (name: string, sandbox: Sandbox): string | undefined => (name === READ_ONLY_NAME ? words.page.readOnlyHelp(sandbox) : name === CHAT_ONLY_NAME ? words.page.chatOnlyHelp : undefined);
const EMPTY: Pick<ToolSet, "tools" | "bash"> = { tools: [], bash: "off" };
const nextLimit: Record<BashLimit, BashLimit> = { all: "read-only", "read-only": "off", off: "all" };

export const noteOf = (row: ToolRow): string => {
  if (row.name === "tool_search" || row.name === "codemode") return words.note.seesOthers;
  const finding = row.look?.finding;
  if (finding) {
    const said = finding.changes || finding.sendsOut ? words.note.effect(finding) : words.note.noNote;
    return row.current === false ? `${said} (${words.note.outOfDate})` : said;
  }
  if (row.readOnlyHint) return words.note.says;
  return row.lookable ? words.note.notRead : "";
};

const nothingKept = { fresh: async () => undefined, seen: () => undefined };

type PageContext = DialogContext & { ui: DialogContext["ui"] & { input?(title: string, placeholder?: string): Promise<string | undefined> } };

/** The whole visit is one flow of the one view, so that a box to type in is drawn in it. */
export async function openToolsets(context: PageContext, dependencies: PageDependencies): Promise<void> {
  const screen = hold(context as never);
  try { await showToolsets(screen.context as unknown as PageContext, dependencies); } finally { screen.end(); }
}

async function showToolsets(context: PageContext, dependencies: PageDependencies): Promise<void> {
  const ui = dialogs(context, nothingKept);
  const named = (name: string) => dependencies.sets().find((set) => set.name === name);

  /** A preset as it is now, the user's changes included: what the list shows is what a set is based on. */
  const presetNamed = (name: string): ToolSet | undefined => (name === NORMAL_NAME ? NORMAL : isPreset(name) ? named(name) ?? PRESETS.find((set) => set.name === name) : undefined);

  const editSet = async (name: string): Promise<void> => {
    await ui.list(async () => {
      const set = named(name);
      if (!set) return { title: words.page.setTitle(name), items: [] };
      /** The set as it is saved now: what another window saved while this page was open stays. */
      const now = () => named(name) ?? set;
      const put = async (next: ToolSet): Promise<Acted> => { if (!await dependencies.save(next)) context.ui.notify(words.notSaved, "warning"); };
      const save = (change: Partial<ToolSet>): Promise<Acted> => put({ ...now(), ...change });
      const rows = await dependencies.tools();
      const sources = [...new Set(rows.map((row) => row.source))];
      const inSet = (tool: string) => set.tools === "all" || set.tools.includes(tool);
      const items: Option[] = sources.flatMap((source) => rows.filter((row) => row.source === source).map((row, place): Option => ({
        id: `tool:${row.name}`, label: row.name, value: noteOf(row), toggle: inSet(row.name),
        ...(place === 0 ? { group: source ?? words.page.groupPi } : {}),
        act: () => {
          const { tools } = now();
          const ticked = tools === "all" ? rows.map((item) => item.name) : tools;
          return save({ tools: ticked.includes(row.name) ? ticked.filter((tool) => tool !== row.name) : [...ticked, row.name] });
        },
      })));
      const base = set.from === undefined ? undefined : presetNamed(set.from);
      const shipped = PRESETS.find((preset) => preset.name === name);
      const actions: Option[] = [
        { id: "bash", label: words.page.bash(set.bash), description: words.page.bashHelp(set.bash, dependencies.hasSandbox()), act: () => save({ bash: nextLimit[now().bash] }) },
        // Without any sandbox, commands never reach the internet: nothing to turn on or off.
        ...(set.bash === "read-only" && dependencies.hasSandbox() ? [{ id: "network", label: words.page.network, description: words.page.networkHelp(dependencies.sandboxed()), toggle: set.network !== false, act: () => save({ network: now().network === false }) }] : []),
        { id: "all", label: words.page.allTools, description: words.page.allToolsHelp, toggle: set.tools === "all", act: () => save({ tools: now().tools === "all" ? [] : "all" }) },
        ...(dependencies.canLook() ? [{ id: "read-code", label: words.page.lookAction, description: words.page.lookActionHelp, opens: true, act: readCode }] : []),
        { id: "key", label: words.page.key(set.key), description: words.page.keyHelp, opens: true, act: async () => {
          const typed = await context.ui.input?.(words.page.keyTitle, set.key ?? "");
          // Removed in another window while the box was open: it stays removed.
          if (typed === undefined || !named(name)) return;
          const { key: _old, ...rest } = now();
          return put(typed.trim() ? { ...rest, key: typed.trim() } : rest);
        } },
        { id: "instructions", label: words.page.instructions(set.instructions), description: words.page.instructionsHelp, opens: true, act: async () => {
          const typed = await changeText(context.ui, words.page.instructionsTitle, now().instructions ?? "");
          // Removed in another window while the box was open: it stays removed.
          if (typed === undefined || !named(name)) return;
          const { instructions: _old, ...rest } = now();
          return put(typed.trim() ? { ...rest, instructions: typed.trim() } : rest);
        } },
        ...(isPreset(name) ? (shipped && !sameChoices(set, shipped) ? [{ id: "reset", label: words.page.reset, description: words.page.resetHelp({ shortcut: set.key !== undefined, instructions: set.instructions !== undefined }), act: async (): Promise<Acted> => {
          // What the user added, the shortcut and the instructions, stays: only the choices are the preset's again.
          const { key, instructions } = now();
          if (key || instructions) return put({ ...shipped, ...(key ? { key } : {}), ...(instructions ? { instructions } : {}) });
          if (!await dependencies.remove(name)) context.ui.notify(words.page.notReset(name), "warning");
        } }] : [])
          : [
            ...(base && !sameChoices(set, base) ? [{ id: "back-to", label: words.page.backTo(base.name), description: words.page.backToHelp(base.name, { shortcut: set.key !== undefined, instructions: set.instructions !== undefined }), act: () => {
              // Whole, so that a choice the preset does not have goes.
              const { key, from, instructions } = now();
              return put({ name, tools: base.tools, bash: base.bash, ...(base.network === undefined ? {} : { network: base.network }), ...(key === undefined ? {} : { key }), ...(from === undefined ? {} : { from }), ...(instructions === undefined ? {} : { instructions }) });
            } }] : []),
            { id: "remove", label: words.page.remove, description: words.page.removeHelp, removes: true as const, act: async (): Promise<Acted> => {
              if (await dependencies.remove(name)) return "leave";
              context.ui.notify(words.page.notRemoved(name), "warning");
            } },
          ]),
      ];
      return { title: words.page.setTitle(name), items, actions, search: true, helpFirst: true };
    });
  };

  /** A page of its own: on the set's page, space turns a tool on or off, so ticks for reading several live here. */
  const readCode = async (): Promise<void> => {
    await ui.list(async () => {
      const rows = (await dependencies.tools()).filter((row) => row.lookable);
      const items = rows.map((row): Option => ({ id: `tool:${row.name}`, label: row.name, value: noteOf(row), opens: true, act: async () => { await dependencies.look([row.name], context); } }));
      return {
        title: words.page.lookTitle, items,
        batch: [{
          id: "look", label: (picked) => words.page.look(picked.length),
          act: async (picked) => { await dependencies.look(picked.map((row) => row.label), context); return picked.map((row) => row.id); },
        }],
      };
    });
  };

  await ui.list(() => ({
    title: words.page.title,
    items: [
      { id: `use:${NORMAL_NAME}`, label: NORMAL.name, value: `${words.page.normal}${dependencies.active() === NORMAL_NAME ? ` (${words.page.inUse})` : ""}`, description: words.page.normalHelp, act: () => dependencies.use(NORMAL_NAME) },
      ...dependencies.sets().map((set): Option => {
        // What a preset does, only while it is that preset; what a set of the user's is for, only the user knows.
        const help = presetHelp(set.name, dependencies.sandboxed() ? "on" : dependencies.hasSandbox() ? "off" : "none");
        const asShipped = help !== undefined && PRESETS.some((preset) => preset.name === set.name && sameChoices(preset, set));
        return {
          id: `use:${set.name}`, label: set.name, value: `${words.page.summary(set)}${dependencies.active() === set.name ? ` (${words.page.inUse})` : ""}`, act: () => dependencies.use(set.name),
          ...(asShipped ? { description: help } : {}),
          ...(isPreset(set.name) ? {} : { remove: async (): Promise<void> => { if (!await dependencies.remove(set.name)) context.ui.notify(words.page.notRemoved(set.name), "warning"); } }),
        };
      }),
      { id: `use:${PURE_PI_NAME}`, label: PURE_PI_NAME, value: words.page.purePi, description: words.page.purePiHelp, avoidCursor: true, act: () => dependencies.use(PURE_PI_NAME) },
    ],
    actions: [
      { id: "edit", label: words.page.edit, description: words.page.editHelp, opens: true, act: async () => {
        const picked = await ui.ask(() => ({ title: words.page.editTitle, actions: dependencies.sets().map((set) => ({ id: set.name, label: set.name })) }));
        if (picked) await editSet(picked);
      } },
      { id: "new", label: words.page.new, description: words.page.newHelp, opens: true, act: async () => {
        // chat-only as it ships is what "Nothing selected" makes, so it is not offered twice.
        const bases: readonly ToolSet[] = [NORMAL, ...dependencies.sets().filter((set) => isPreset(set.name) && !sameChoices(set, EMPTY))];
        const start = await ui.ask(() => ({ title: words.page.newTitle, actions: [
          { id: "empty", label: words.page.newEmpty, description: words.page.newEmptyHelp },
          ...bases.map((set) => ({ id: `from:${set.name}`, label: words.page.newFrom(set.name), description: words.page.newFromHelp(set) })),
        ] }));
        if (!start) return;
        const base = start.startsWith("from:") ? presetNamed(start.slice("from:".length)) : undefined;
        // A name that cannot be used asks again: the start chosen is kept.
        let name: string | undefined;
        for (;;) {
          name = (await context.ui.input?.(words.page.newName))?.trim();
          if (!name) return;
          if (!validName(name)) { context.ui.notify(words.page.badName, "warning"); continue; }
          if (named(name)) { context.ui.notify(words.page.nameTaken(name), "warning"); continue; }
          break;
        }
        const made: ToolSet = base ? { name, tools: base.tools, bash: base.bash, ...(base.network === undefined ? {} : { network: base.network }), from: base.name } : { name, ...EMPTY };
        if (!await dependencies.save(made)) { context.ui.notify(words.notSaved, "warning"); return; }
        await editSet(name);
      } },
    ],
  }));
}
