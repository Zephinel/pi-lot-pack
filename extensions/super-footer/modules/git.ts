import { part, type FooterModule, type Part, type Snapshot, type Value } from "./types.ts";

/** The branch as the module shows it. */
const branchOf = (snapshot: Snapshot, words: Parameters<FooterModule["forms"]>[1]): Part | undefined =>
  snapshot.branch === null ? undefined : snapshot.branch === "detached" ? part(words.modules.git.detached, "warning") : part(snapshot.branch, "accent");

export const gitBranch: FooterModule = {
  id: "git.branch",
  group: "git",
  priority: 80,
  forms(snapshot, words) {
    const branch = branchOf(snapshot, words);
    return branch && { full: [branch] };
  },
  values: { branch: (snapshot, words) => { const branch = branchOf(snapshot, words); return branch && [branch]; } },
};

/** A count of the tree as a bare number, for a format: none when it is 0. */
const count = (key: "conflicts" | "staged" | "modified" | "untracked" | "ahead" | "behind", tone: Part["tone"]): Value =>
  (snapshot) => (snapshot.git?.[key] ? [part(String(snapshot.git[key]), tone)] : undefined);

/** Changes in the working tree and commits not yet pushed or pulled; nothing for a clean tree in step. */
export const gitStatus: FooterModule = {
  id: "git.status",
  group: "git",
  priority: 75,
  forms(snapshot, words) {
    const state = snapshot.git;
    if (!state) return undefined;
    const marks = words.modules.git;
    const counts: [number, (count: number) => string, Part["tone"]][] = [
      [state.conflicts, marks.conflicts, "error"],
      [state.staged, marks.staged, "success"],
      [state.modified, marks.modified, "warning"],
      [state.untracked, marks.untracked, "muted"],
      [state.ahead, marks.ahead, "muted"],
      [state.behind, marks.behind, "muted"],
    ];
    const shown = counts.filter(([count]) => count > 0);
    if (!shown.length) return undefined;
    const full = shown.flatMap(([count, mark, tone], index) => [...(index ? [part(" ", "dim")] : []), part(mark(count), tone)]);
    const changed = state.conflicts + state.staged + state.modified + state.untracked;
    const tone = state.conflicts ? "error" : "warning";
    const travel = [...(state.ahead ? [part(marks.ahead(state.ahead), "muted")] : []), ...(state.behind ? [part(marks.behind(state.behind), "muted")] : [])];
    return {
      full,
      short: [...(changed ? [part(marks.changed(changed), tone)] : []), ...travel],
      min: changed ? [part(marks.dirty, tone)] : travel,
    };
  },
  values: {
    branch: (snapshot, words) => { const branch = branchOf(snapshot, words); return branch && [branch]; },
    conflicts: count("conflicts", "error"),
    staged: count("staged", "success"),
    modified: count("modified", "warning"),
    untracked: count("untracked", "muted"),
    ahead: count("ahead", "muted"),
    behind: count("behind", "muted"),
  },
};
