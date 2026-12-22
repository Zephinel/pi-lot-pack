/**
 * The sandbox's guide and page: turning the sandbox on the first time goes through a short guide
 * that asks only what applies here; afterwards one page changes each thing, at once. Everything is kept in the
 * user's own sandbox file. Pi's own dialogs only.
 */

import type { Told } from "../../../src/permissions/system-error.ts";
import { tooBroad } from "../../../src/permissions/rules/directories.ts";
import { RECOMMENDED_SITES, SITE_GROUPS } from "../../../src/permissions/sandbox/sites.ts";
import type { Problem } from "../../../src/permissions/storage/shapes.ts";
import { text } from "../copy.ts";
import type { GuideAnswers, Saved, SandboxEdit, SandboxList, SandboxSeen, SandboxSettings } from "../sandbox.ts";
import { sandboxText } from "../sandbox-copy.ts";
import { asSetting, type Acted, type DialogContext, type Dialogs, type Option } from "../../shared/dialog.ts";
import { pickPath } from "../../shared/path-picker.ts";
import { fromHome } from "../../shared/paths.ts";
import type { Seen } from "./main.ts";

const { guide, page } = sandboxText;

interface Context extends DialogContext {
  ui: DialogContext["ui"] & {
    confirm?(title: string, message: string): Promise<boolean>;
    input?(title: string, placeholder?: string): Promise<string | undefined>;
    notify(message: string, type?: "info" | "warning" | "error"): void;
  };
}

/** What the page needs of the sandbox: its state and settings, and the changes it makes. */
export interface SandboxControl {
  state(): { ready: boolean; failure?: Told; available: boolean; broken?: boolean; folders?: boolean; forSession?: boolean; inPass?: boolean; inPassForSession?: boolean; usedInPass?: boolean };
  /** What the user's file says that cannot be used. */
  problems?(): readonly Problem[];
  settings(): SandboxSettings;
  /** Whether commands run outside it because the permission mode is You Shall Pass and it is not set to be used there. */
  passing?(): boolean;
  /** `since`: the file as the page that chose it showed it; `changed` when another window changed the switch meanwhile. */
  save(enabled: boolean, since?: SandboxSeen): Promise<boolean | "changed">;
  /** Applied to what the file holds when it is saved; `since`: what the page that chose it showed. */
  update(edit: SandboxEdit, since?: SandboxSeen): Promise<Saved>;
  /** The file as this window reads it now. */
  seen(): SandboxSeen;
  caches(): string[];
  /** The user's home folder, for a folder typed on the page. */
  home: string;
  /** A folder as the sandbox will take it: what its breadth is judged on (BF-1). */
  resolve(path: string): string;
  groups(): string[];
  secretNames(): string[];
  guideAnswers: GuideAnswers;
  /** What questions allowed for this session in place of a rule: off macOS, the commands that name only the folders. */
  forget?(): Promise<void>;
}

/** Whether commands run in the sandbox in You Shall Pass: it is set to be used in it, and runs. */
export const sandboxedInPass = (control: Pick<SandboxControl, "state"> | undefined): boolean => control?.state().usedInPass === true;

const groupName = (group: string) => sandboxText.groups[group] ?? group;
const toggle = (list: readonly string[], item: string) => (list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item]);
/** An item taken from a list or added to it, as the page shows it now. */
const toggled = (key: SandboxList, list: readonly string[], item: string): SandboxEdit => (list.includes(item) ? { remove: { [key]: [item] } } : { add: { [key]: [item] } });
/** The choices made among some items: those chosen added, the others taken away; items not offered stay as they are. */
const chosenAmong = (key: SandboxList, offered: readonly string[], chosen: readonly string[]): SandboxEdit =>
  ({ add: { [key]: chosen }, remove: { [key]: offered.filter((item) => !chosen.includes(item)) } });

/** The variables that look secret, each switched on or off at once by `change`. `goOn`, in the guide: an action that ends it and goes on. */
async function chooseVariables(ui: Dialogs<Seen>, names: readonly string[], kept: () => readonly string[], title: string, change: (name: string, seen: Seen) => Promise<Acted> | Acted, goOn?: () => void): Promise<void> {
  await ui.list((seen) => ({
    title,
    items: names.map((name) => ({ id: `name:${name}`, label: name, toggle: kept().includes(name), act: () => change(name, seen) })),
    ...(goOn ? { actions: [{ id: "continue", label: guide.goOn, opens: true, act: (): Acted => { goOn(); return "leave"; } }] } : {}),
  }));
}

/** Yes or no, and the like: which was answered, by its place among `answers`. */
const choose = async (ui: Dialogs<Seen>, title: string, answers: readonly string[]) => {
  const picked = await ui.ask(() => ({ title, actions: answers.map((label, place) => ({ id: `${place}`, label })) }));
  return picked === undefined ? undefined : answers[Number(picked)];
};

/** The guide: what applies here, then one confirmation. Stopped halfway, the answers given are kept for this Pi, and nothing is saved. */
export async function runSandboxGuide(context: Context, ui: Dialogs<Seen>, control: SandboxControl): Promise<void> {
  if (!control.state().available) return context.ui.notify(text.sandbox.onlyMac, "warning");
  const answers = control.guideAnswers;
  const caches = control.caches();
  const groups = control.groups();
  if (answers.groups === undefined && groups.length) {
    const picked = await choose(ui, guide.sites(groups.map(groupName)), [guide.yes, guide.no]);
    if (!picked) return;
    answers.groups = picked === guide.yes ? groups : [];
  }
  const names = control.secretNames();
  // Asked until it is answered: the list of variables answers it with Continue only. Left with ←, the question comes
  // again; with Esc, as anywhere, the first page. What was ticked in it is kept for the next time it opens.
  if (names.length) {
    const ticked = () => answers.ticked ?? [];
    await ui.ask(() => (answers.keep !== undefined ? undefined : { title: guide.variables(names), actions: [
      { id: "keep-out", label: guide.keepOut(names.length), act: () => { answers.keep = []; } },
      { id: "choose", label: guide.choose(names.length), opens: true, again: true, act: () => chooseVariables(ui, names, ticked, guide.chooseTitle, (name) => { answers.ticked = toggle(ticked(), name); }, () => { answers.keep = [...ticked()]; }) },
    ] }));
    if (answers.keep === undefined) return;
  }
  const chosenGroups = answers.groups ?? [];
  const hidden = names.filter((name) => !(answers.keep ?? []).includes(name)).length;
  let saved: boolean | undefined;
  // What is turned on is what the confirmation says, saved from the file as it was then. Whether commands may
  // change the cache folders is chosen here, with the switch (it was a question of its own before it).
  const turnOn = (writable: readonly string[]) => (seen: Seen) => async (): Promise<Acted> => {
    const among = [chosenAmong("writable", caches, writable), chosenAmong("groups", groups, chosenGroups), chosenAmong("keep", names, answers.keep ?? [])];
    const done = await control.update({ guided: true, add: Object.assign({}, ...among.map((edit) => edit.add)), remove: Object.assign({}, ...among.map((edit) => edit.remove)) }, seen.sandbox);
    if (done === "changed") return "changed";
    saved = done === "saved" && await control.save(true) === true;
  };
  await ui.ask((seen) => ({ title: guide.confirm(caches, chosenGroups.map(groupName), hidden), actions: [
    { id: "on", label: guide.on, act: turnOn(caches)(seen) },
    ...(caches.length ? [{ id: "on-without-caches", label: guide.onWithoutCaches(caches.length), act: turnOn([])(seen) }] : []),
    { id: "not-now", label: guide.notNow },
  ] }));
  if (saved === undefined) return;
  for (const key of Object.keys(answers) as (keyof GuideAnswers)[]) delete answers[key];
  context.ui.notify(text.page.rows.sandboxChanged(true, saved, control.state().failure), "info");
}

/** The sandbox's page: the switch, and each thing it can change and reach, changed at once. */
export async function openSandbox(context: Context, ui: Dialogs<Seen>, control: SandboxControl): Promise<void> {
  if (!control.state().available) return context.ui.notify(text.sandbox.onlyMac, "warning");
  if (!control.settings().guided) return runSandboxGuide(context, ui, control);
  // A file that cannot be read is said to be the reason by the sandbox itself. One changed meanwhile by another
  // window is not saved, and the page shows it as it is.
  const change = async (edit: SandboxEdit, seen: Seen): Promise<Acted> => {
    const saved = await control.update(edit, seen.sandbox);
    if (saved === "changed") return "changed";
    if (saved !== "saved") context.ui.notify(page.notSaved, "warning");
  };
  const back: Option = { id: "back", label: text.page.back };
  const setting = (id: string, name: string, label: string, description: string, act: () => Promise<unknown>, opens = true): Option => ({ id, label, description, column: asSetting(name, label), act: async () => (await act()) === "changed" ? "changed" : undefined, ...(opens ? { opens: true as const } : {}) });
  /** An item of a list kept in the file, opened to be taken out. */
  const listed = (key: SandboxList, item: string, takeOut: string) => async () => { await ui.ask((seen) => ((control.settings()[key] ?? []).includes(item)
    ? { title: item, actions: [{ id: "out", label: takeOut, removes: true, act: () => change({ remove: { [key]: [item] } }, seen) }, back] } : undefined)); };
  const sites = (now: SandboxSettings) => page.sites((now.groups ?? []).length + (now.domains ?? []).length, now.allSites === true);
  // Each page reads the settings once, as it is shown; what its rows do is made from that. What can be done
  // stands apart, below what is listed.
  await ui.list((seen) => { const now = control.settings(); const state = control.state(); return {
    title: control.passing?.() ? `${page.title}\n${page.passing}` : page.title,
    items: [
      // The switch changes in place, as the others do; the file is saved as it was when shown.
      { onOff: true, ...setting("state", page.settings.state, page.state(now.enabled), page.help.state, async () => {
        const on = !now.enabled;
        const saved = await control.save(on, seen.sandbox);
        if (saved === "changed") return "changed";
        context.ui.notify(text.page.rows.sandboxChanged(on, saved, on ? control.state().failure : undefined), "info");
      }, false) },
      setting("caches", page.settings.caches, page.caches(now.writable ?? []), page.help.caches, () => ui.list((inside) => { const caches = control.settings().writable ?? []; return {
        title: page.caches(caches),
        items: [...new Set([...control.caches(), ...caches])].map((path) => ({
          id: `path:${path}`, label: path, toggle: caches.includes(path), act: () => change(toggled("writable", caches, path), inside),
        })),
        actions: [{ id: "add", label: page.addCache, opens: true, act: async () => {
          // Caches are in the home folder: it is shown first, and a folder in it is kept from `~`, as the page shows it.
          const picked = await pickPath(context, { title: page.addCacheInput, pick: "folder", start: control.home, home: control.home });
          if (!picked) return;
          const written = fromHome(picked, control.home);
          // Judged as the folder the sandbox will take, links followed and `..` taken the same way.
          const path = control.resolve(written);
          // A folder too broad, or one holding passwords and keys, is refused as when trusting a directory.
          if (tooBroad(path, control.resolve("~"))) return void context.ui.notify(text.trust.tooBroad(written), "warning");
          return change({ add: { writable: [written] } }, inside);
        } }],
      }; })),
      setting("sites", page.settings.sites, sites(now), page.help.sites, () => ui.list((inside) => {
        const shown = control.settings();
        const toggles: Option[] = [
          ...Object.keys(SITE_GROUPS).map((group) => ({ id: `group:${group}`, label: groupName(group), toggle: (shown.groups ?? []).includes(group), act: () => change(toggled("groups", shown.groups ?? [], group), inside) })),
          { id: "all", label: page.all(RECOMMENDED_SITES.length), toggle: shown.allSites === true, act: async () => {
            // Turning the full list on first says what it allows; off needs no question.
            const on = shown.allSites === true;
            if (!on && await ui.ask(() => ({ title: `${page.allTitle}\n${page.allBody(RECOMMENDED_SITES.length)}`, actions: [{ id: "yes", label: guide.yes }, { id: "no", label: guide.no }] })) !== "yes") return;
            return change({ allSites: !on }, inside);
          } },
        ];
        const hosts: Option[] = (shown.domains ?? []).map((host) => ({ id: `site:${host}`, label: page.saved(host), opens: true as const, act: listed("domains", host, page.remove), remove: () => change({ remove: { domains: [host] } }, inside) }));
        // Sites saved one by one can be ticked and taken back together; the switches then stand below them.
        const ticking = hosts.length > 1;
        return {
          title: sites(shown),
          items: ticking ? hosts : [...toggles, ...hosts],
          actions: ticking ? toggles : [],
          batch: ticking ? [{ id: "take-back", removes: true as const, label: (rows: readonly Option[]) => text.page.batch.remove(rows.length), act: async (rows: readonly Option[]) => {
            const taken = rows.map((row) => row.id.slice("site:".length));
            return (await change({ remove: { domains: taken } }, inside)) === "changed" ? "changed" as const : rows.map((row) => row.id);
          } }] : [],
        };
      })),
      setting("variables", page.settings.variables, page.variables(now.keep ?? []), page.help.variables, async () => {
        const kept = () => control.settings().keep ?? [];
        // Only the name changed here: another window's choice about another name stays.
        await chooseVariables(ui, [...new Set([...control.secretNames(), ...kept()])], kept, page.settings.variables, (name, seen) => change(toggled("keep", kept(), name), seen));
      }),
      { onOff: true, ...setting("ssh", page.settings.ssh, page.ssh(now.sshAgent === true), page.help.ssh, () => change({ sshAgent: !now.sshAgent }, seen), false) },
      { onOff: true, ...setting("pass", page.settings.inPass, page.inPass(state.inPass === true, state.inPassForSession === true), page.help.inPass, () => change({ inPass: state.inPass !== true }, seen), false) },
      setting("outside", page.settings.outside, page.outside(now.outside ?? []), page.help.outside, () => ui.list((inside) => { const commands = control.settings().outside ?? []; return {
        title: page.outside(commands),
        items: commands.map((command) => ({ id: `command:${command}`, label: command, opens: true as const, act: listed("outside", command, page.remove), remove: () => change({ remove: { outside: [command] } }, inside) })),
        actions: [{ id: "add", label: page.addOutside, opens: true, act: async () => {
          const typed = (await context.ui.input?.(page.addOutsideInput))?.trim().replace(/\s+/g, " ");
          if (typed) return change({ add: { outside: [typed] } }, inside);
        } }],
        batch: commands.length > 1 ? [{ id: "remove", removes: true as const, label: (rows: readonly Option[]) => text.page.batch.remove(rows.length), act: async (rows: readonly Option[]) => {
          const taken = rows.map((row) => row.id.slice("command:".length));
          return (await change({ remove: { outside: taken } }, inside)) === "changed" ? "changed" as const : rows.map((row) => row.id);
        } }] : [],
      }; })),
    ],
    actions: [{ id: "again", label: page.again, opens: true, act: () => runSandboxGuide(context, ui, control) }],
  }; });
}
