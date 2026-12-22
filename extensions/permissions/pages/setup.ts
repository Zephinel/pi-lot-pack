/**
 * The first-run question: where Pi may work, which every task needs, and a closing line that says where to change
 * things. Esc keeps the defaults. It uses Pi's own dialogs, so it works the same in the terminal UI and over RPC. All
 * wording comes from `copy.ts`.
 */
import { directoryRisk } from "../../../src/permissions/rules/directories.ts";
import type { RulesStore } from "../../../src/permissions/rules/store.ts";
import { text } from "../copy.ts";
import { fromHome } from "../../shared/paths.ts";
import type { Acted, Dialogs } from "../../shared/dialog.ts";
import type { Seen } from "./main.ts";

/** You Shall Pass is confirmed once before it takes effect. `sandboxed`: commands run in the sandbox in it. */
export async function confirmPass(ui: Dialogs<Seen>, sandboxed: boolean): Promise<boolean> {
  return await ui.ask(() => ({ title: `${text.setup.passTitle}\n${text.setup.passBody(sandboxed)}`, actions: [{ id: "yes", label: text.setup.passYes }, { id: "no", label: text.setup.passNo }] })) === "yes";
}

export interface DialogContext {
  cwd: string;
  hasUI: boolean;
  ui: {
    select(title: string, options: string[], opts?: { signal?: AbortSignal }): Promise<string | undefined>;
    input?(title: string, placeholder?: string): Promise<string | undefined>;
    confirm?(title: string, message: string): Promise<boolean>;
    notify(message: string, type?: "info" | "warning" | "error"): void;
  };
}

export interface SetupOptions {
  rules: RulesStore;
  home: string;
  /** The directory as the disk knows it, and the root of its repository. */
  resolve: (path: string) => string;
  projectRoot: string;
  /** Where programs keep temporary files, as the disk knows them. */
  temporary: readonly string[];
  /** The turn the first-run question is asked in: stopping it closes the question as Esc would. */
  signal?: AbortSignal;
}

/** The folders the guide offers: this one and its project's, unless one is too broad or shared to offer. */
export function folderChoices(context: Pick<DialogContext, "cwd">, options: Pick<SetupOptions, "home" | "resolve" | "projectRoot" | "temporary" | "rules">): string[] {
  const cwd = options.resolve(context.cwd);
  const root = options.resolve(options.projectRoot);
  return [...new Set([cwd, root])].filter((path) => directoryRisk(path, options.home, options.temporary, options.rules.current().rules.pi?.folder) === "ok");
}

/** Each answer is saved from what its question showed. */
export async function runSetup(context: DialogContext, ui: Dialogs<Seen>, options: SetupOptions): Promise<void> {
  const { rules, home } = options;
  const cwd = options.resolve(context.cwd);
  const root = options.resolve(options.projectRoot);
  const signal = options.signal ? { signal: options.signal } : {};
  // Asked or not, the question counts as done for this project once it has started: it must not come back at every start.
  await rules.apply({ kind: "asked", project: options.projectRoot });
  const add = (paths: readonly string[], seen: Seen): Promise<Acted> => rules.apply(paths.map((path) => ({ kind: "add" as const, scope: "global" as const, rule: { type: "directory" as const, path, access: "read-and-change" as const } })), seen.rules).then((result) => (result.changed ? "changed" : undefined));

  const candidates = folderChoices(context, options);
  if (candidates.length) {
    await ui.ask((seen) => ({
      title: text.setup.whereTitle,
      actions: [
        ...candidates.map((path) => ({ id: `path:${path}`, label: path === root && path !== cwd ? text.setup.wholeRepository(fromHome(path, home)) : text.setup.thisDirectory(fromHome(path, home)), act: () => add([path], seen) })),
        { id: "nowhere", label: text.setup.nowhere },
      ],
    }), signal);
  }
  context.ui.notify(text.setup.firstDone);
}
