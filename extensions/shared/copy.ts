/** Every word of the shared terminal components. An extension's own words are in its own copy file. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
const CHANGED = "This setting changed in another Pi window, or in its file, while this page was open. Your choice was not applied. The page now shows the current settings.";
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export const words = {
  screen: { yes: "Yes", no: "No" },
  page: {
    back: "Back",
    close: "Close",
    /** The second of two rows that read the same, and so on: no two rows of a list read alike. */
    again: (line: string, count: number) => `${line} (${count})`,
    /** Nothing was done, and the page shows it as it is now. */
    changed: CHANGED,
    /** The same, for ticked rows: those that changed are ticked no more, the others still are. */
    changedRows: (rows: readonly string[]) => `${CHANGED} No longer selected: ${rows.join(", ")}.`,
    keys: {
      navigate: "move", select: "choose", open: "open", back: "back", close: "close", tick: "select", toggle: "turn on or off", remove: "remove", next: "next", type: "type to search", toActions: "actions", toList: "list",
      clearSearch: "clear search", noMatch: "No matching items", hiddenBySearch: (count: number) => ` (${count} hidden by the search)`,
      // A page of text longer than the screen.
      scroll: "scroll", lines: (first: number, last: number, total: number) => `Lines ${first}–${last} of ${total}`,
    },
    batch: {
      several: "Select several…", title: "Select the items that you want, then choose what to do with them",
      withSelected: (count: number) => `With selected (${count})…`,
      withTitle: (count: number) => (count === 1 ? "Choose what to do with the selected item" : `Choose what to do with the selected items (${count})`),
      /** Said in place of the keys when one of these is chosen with nothing ticked. */
      noneTicked: "Nothing is selected. Press Space on the items that you want.",
    },
  },
  prompt: {
    fromScript: "A script started this command. Pi did not write it itself.",
    inFolder: (folder: string) => `in ${folder}`,
    /** What the options named store, in their own words. */
    covers: (labels: readonly string[]) => (labels.length === 0 ? "This covers:" : `${list(labels.map((label) => `“${label}”`))} ${labels.length === 1 ? "covers" : "cover"}:`),
    choose: "choose",
    /** The way to read the rest of a long question. */
    scroll: "scroll", sayWhy: "deny, tell Pi why", stop: "stop",
  },
};
