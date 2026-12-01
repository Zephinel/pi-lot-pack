/** Every word of the copy shortcut that the user reads. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
export const words = {
  commandHelp: "Change the shortcut that copies the last agent message",
  current: (shortcut: string) => `The shortcut that copies the last agent message is ${shortcut}.`,
  shortcutHelp: "Copy the last agent message to the clipboard",
  copied: "Copied the last agent message to the clipboard.",
  nothingToCopy: "No agent messages to copy yet.",
  notCopied: "The last agent message was not copied to the clipboard.",
  unsupported: (fallback: string) => `The saved copy shortcut is not supported. Using ${fallback} instead.`,
  changeTitle: (now: string) => `Shortcut to copy the last agent message (now ${now}). This applies after /reload.`,
  notAShortcut: (typed: string) => `${typed} is not a supported shortcut. Nothing changed.`,
  piKey: (shortcut: string) => `${shortcut} is already one of Pi's keys and cannot be used here. Nothing changed.`,
  saved: (shortcut: string) => `Copy shortcut saved as ${shortcut}. Run /reload to use it.`,
  notSaved: (file: string) => `The shortcut was not saved. Check ${file}, then try again.`,
};
