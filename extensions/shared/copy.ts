/** Every word of the shared terminal components. An extension's own words are in its own copy file. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
const CHANGED = "This setting changed in another Pi window, or in its file, while this page was open. Your choice was not applied. The page now shows the current settings.";
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export const words = {
  screen: { yes: "Yes", no: "No" },
  page: {
    back: "Back",
    close: "Close",
    /** In Pi's own dialog, which has no tab bar: the page's title with the tab shown, and the row for another tab. */
    inTab: (title: string, tab: string) => `${title} (${tab})`,
    goToTab: (tab: string) => `Go to ${tab}`,
    /** The second of two rows that read the same, and so on: no two rows of a list read alike. */
    again: (line: string, count: number) => `${line} (${count})`,
    /** Nothing was done, and the page shows it as it is now. */
    changed: CHANGED,
    /** The same, for ticked rows: those that changed are ticked no more, the others still are. */
    changedRows: (rows: readonly string[]) => `${CHANGED} No longer selected: ${rows.join(", ")}.`,
    keys: {
      navigate: "move", select: "choose", open: "open", back: "back", firstPage: "first page", close: "close", tick: "select", toggle: "turn on or off", remove: "remove", play: "play", type: "type to search", press: "type", search: "to search", toActions: "go to actions", toOne: (row: string) => `go to ${row}`, toList: "back to list",
      position: (at: number, total: number) => `${at} of ${total}`,
      closeSearch: "close search", noMatch: "No matching items", hidden: (count: number, search: boolean, filter: boolean) => ` (${count} hidden by the ${search && filter ? "search and the filter" : filter ? "filter" : "search"})`,
      /** The items in one state, or all of them, above a list that can show only those; then the key for the next. */
      all: "All", inState: (state: string, count: number) => `${state} (${count})`, filter: "to filter",
      switchTab: "switch tabs",
      /** In a row that is a text field, as in Pi's own text box. */
      submit: "submit", cancel: "cancel",
      /** On a page that waits for something. */
      stop: "stop",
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
  /** Choosing a file or folder by going through the folders (`path-picker.ts`). */
  pick: {
    useFolder: "Use this folder",
    /** The folder a list shows, under the title: a path alone left the user to guess what it was. */
    current: (folder: string) => `Current folder: ${folder}`,
    up: "..", upHelp: "Shows the folder that contains this one.",
    /** What ← does in a folder opened from another, in the keys. */
    previous: "back one folder",
    goTo: "Go to…", goToHelp: "Opens another folder, or a path that you type.", goToTitle: "Go to",
    typePath: "Type a path…", typeHelp: "A path that you type or paste. You can also drag a file or folder into the terminal.",
    /** A folder made in the folder shown, and chosen. */
    newFolder: "New folder…", newFolderHelp: "Creates a folder here and chooses it.",
    newFolderTitle: (folder: string) => `Name of the new folder in ${folder}`, newFolderPlaceholder: "Pi settings",
    /** A name that some computer refuses: the folder may be synced to one. */
    badFolderName: (name: string) => `${name.trim() || "That"} cannot be a folder name because some computers do not allow it. Do not use / \\ : * ? " < > | or a dot at the end, or a name such as CON or NUL.`,
    folderTaken: (name: string) => `This folder already has an item named ${name}.`,
    /** Why the folder was not made, after where. */
    folderNotMade: (folder: string, why: "denied" | "long" | "read-only" | "full" | "gone" | "other") => `The folder could not be created in ${folder}${{
      denied: ". Make sure that you are allowed to write there.",
      long: " because the name is too long.",
      "read-only": " because it is read-only.",
      full: " because the disk is full.",
      gone: " because that folder is no longer there.",
      other: ".",
    }[why]}`,
    /** What is chosen, as the picker's title; a path that is not absolute is in the folder shown. */
    typeTitle: (title: string, folder: string) => `${title} (a full path, or one in ${folder})`,
    empty: "This folder is empty.",
    noFolders: "There are no folders here.",
    more: (shown: number, total: number) => `Only the first ${shown} of ${total} items are listed. To choose another item, type its path.`,
    unreadable: (folder: string) => `${folder} could not be opened. Make sure that it exists and that you are allowed to read it.`,
    startMoved: (asked: string, shown: string) => `${asked} could not be opened, so ${shown} is shown.`,
  },
  prompt: {
    fromScript: "A script started this command. Pi did not write it itself.",
    inFolder: (folder: string) => `in ${folder}`,
    /** What the options named store, in their own words. */
    covers: (labels: readonly string[]) => (labels.length === 0 ? "This covers:" : `${list(labels.map((label) => `“${label}”`))} ${labels.length === 1 ? "covers" : "cover"}:`),
    choose: "choose",
    /** The way to read the rest of a long question. */
    scroll: "scroll", sayWhy: "deny, tell Pi why", addNote: "allow, add a note", stop: "stop",
    /** While a note is typed: what Enter does, and the line under the text box. */
    allow: "allow", deny: "deny", back: "back",
    noteHelp: "The call runs as it is. Pi reads your note afterward.",
    whyHelp: "The call does not run. Pi reads your reason.",
  },
};
