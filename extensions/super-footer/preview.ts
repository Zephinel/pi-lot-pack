/**
 * A preview of the footer on the settings pages (as ccstatusline does): drawn by the footer's own view
 * from sample data in which every module has something to show, for the settings as they are now, so each change is
 * seen at once whatever the session holds. Other extensions' status texts and items are the session's own: they cannot be
 * made up, and the user changes them on these pages. The rows above the input box stand above a line
 * for it, as Pi draws them.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

import { compose } from "./compose.ts";
import type { Words } from "./copy.ts";
import type { Snapshot, Status } from "./modules/types.ts";
import type { Segment } from "./protocol.ts";
import type { Settings } from "./settings.ts";
import { createFooterView } from "./view.ts";

/**
 * A working session: a tool runs, the model thinks hard, the context is well used, and a few files changed; it signs in
 * with a subscription, started half an hour ago, runs in a container, in a linked worktree halfway through a rebase.
 */
export const SAMPLE: Snapshot = {
  cwd: "/Users/you/projects/pi-lot-pack", home: "/Users/you", branch: "main", sessionName: "footer design",
  model: { id: "Navi 1.0", provider: "pi-lot-pack", reasoning: true }, thinking: "xhigh",
  context: { percent: 72, tokens: 144_000, window: 200_000 },
  usage: { input: 1_200_000, output: 48_000, cacheRead: 890_000, cacheWrite: 12_000, cost: 1.84 }, cacheHit: 94, subscription: true,
  git: { ahead: 1, behind: 0, staged: 1, modified: 2, untracked: 0, conflicts: 0, added: 120, removed: 34 },
  activity: { tools: [["bash", 2]] }, busy: true, statuses: [],
  now: 0, counts: { messages: 24, turns: 6, compactions: 1 }, startedAt: -1_800_000, turn: { startedAt: undefined, lastMs: 42_000 },
  speed: { perSecond: 62, now: false }, compactAt: 180_000, sessionId: "4f2a9c1e", version: "1.5.0", host: { name: "studio", remote: false },
  container: "docker", runtime: { name: "node", version: "24.19.0" }, pr: { number: 142, draft: false, checks: "passed" },
  repo: { operation: "rebase 2/5", worktree: "footer-look" }, custom: new Map(),
};

/** What other extensions show in this session now: their status texts and the items they sent. */
export interface Others {
  readonly statuses: readonly Status[];
  readonly segments: readonly Segment[];
}

/** The preview's lines for `width`: the rows above the input box, a line for the input box, then the footer's rows. */
export function previewLines(theme: Theme, settings: Settings, words: Words, width: number, others: Others): string[] {
  const composed = compose({ ...SAMPLE, statuses: others.statuses }, settings, words, others.segments);
  const draw = (above: boolean) => {
    const rows = composed.filter((_, at) => Boolean(settings.rows[at]?.above) === above);
    if (!rows.length) return [];
    const view = createFooterView(theme, {
      rows: () => rows,
      fallback: () => "",
      look: () => ({ palette: settings.palette, effects: settings.effects, fillColor: settings.fillColor, busy: true, plain: Boolean(process.env.NO_COLOR), rowGap: settings.rowGap }),
    });
    return view.render(width);
  };
  const input = theme.fg("dim", truncateToWidth(`─ ${words.menu.layout.input} ${"─".repeat(width)}`, width, ""));
  return [...draw(true), input, ...draw(false)];
}
