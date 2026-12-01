import type { Words } from "./copy.ts";
import { ALWAYS_SHOWN, OTHERS, statusId } from "./modules/index.ts";
import type { Status } from "./modules/types.ts";
import type { Segment } from "./protocol.ts";
import type { Settings } from "./settings.ts";
import type { Drawn } from "./view.ts";
import { type CommandState, spoken } from "./extras.ts";

export interface CheckInput {
  readonly file: string;
  readonly settings: { readonly exists: boolean; readonly problem: string | undefined; readonly kept: boolean; readonly unknown: readonly string[] };
  /** The settings in use: where an item can go, and which are hidden. */
  readonly layout: Settings;
  readonly drawn: Drawn | undefined;
  readonly segments: readonly Segment[];
  readonly statuses: readonly Status[];
  readonly otherFooters: readonly string[];
  /** The trusted folder the project's programs run in here (git, gh, a runtime), or undefined. */
  readonly trusted: string | undefined;
  /** The user's own commands. */
  readonly commands: readonly CommandState[];
}

/** What `/super-footer check` says, line by line. */
export function checkLines(input: CheckInput, words: Words): string[] {
  const say = words.check;
  const lines: string[] = [];
  const { settings } = input;
  lines.push(settings.problem ? say.settingsProblem(input.file, settings.problem, settings.kept) : settings.exists ? say.settingsUsed(input.file) : say.settingsMissing(input.file));
  if (settings.unknown.length) lines.push(say.settingsUnknown(settings.unknown));
  lines.push(input.trusted ? say.trusted(input.trusted) : say.notTrusted);
  for (const command of input.commands) {
    const state = !command.placed ? say.command.notPlaced : !command.runs ? say.command.notAllowed : command.output === undefined ? say.command.noOutput : say.command.shows(command.output);
    lines.push(say.command.line(`custom.${command.name}`, spoken(command.cmd), command.every, state));
  }
  if (input.otherFooters.length) lines.push(say.otherFooters(input.otherFooters));
  if (input.drawn?.error) lines.push(say.drawFailed(input.drawn.error));
  const noRoom = new Set(input.drawn?.hidden ?? []);
  const named = new Set(input.layout.rows.flatMap((row) => [...row.left, ...row.right]));
  // Why an item is not drawn, in the order compose decides it: the settings hide it, no row has a place for it, or the
  // row had no room for it at the last width.
  const why = (id: string) =>
    input.layout.hide.includes(id) ? say.why.hidden : !named.has(id) && !named.has(OTHERS) ? say.why.noPlace : noRoom.has(id) ? say.why.noRoom : undefined;
  lines.push("");
  if (!input.segments.length) lines.push(say.noSegments);
  else {
    lines.push(input.drawn?.width === undefined ? say.segments : say.segmentsAt(input.drawn.width));
    for (const segment of input.segments) lines.push(say.segment(segment.id, segment.text, why(segment.id)));
  }
  if (input.statuses.length) {
    lines.push("", say.statuses);
    // A status text is cut before it is left out, and has a place in every layout; the Modules page hides one, but not
    // the permission status. With no column left for it at the last width, it is not drawn, and this says so.
    for (const { key, text } of input.statuses) {
      const id = statusId(key);
      lines.push(say.status(id, text, input.layout.hide.includes(id) && !ALWAYS_SHOWN.has(id) ? say.why.hidden : noRoom.has(id) ? say.why.noRoom : undefined));
    }
  }
  return lines;
}
