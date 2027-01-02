/** Every word of the copy shortcut that the user reads. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
export const words = {
  commandHelp: "Change the shortcut that copies Pi's last message",
  current: (shortcut: string) => `The shortcut that copies Pi's last message is ${shortcut}.`,
  shortcutHelp: "Copy Pi's last message to the clipboard",
  copied: "Copied Pi's last message to the clipboard.",
  nothingToCopy: "No messages from Pi to copy yet.",
  notCopied: "Pi's last message was not copied to the clipboard.",
  /** In a remote session: the text is not on the computer the user sits at. */
  remoteOnly: (why: "too-long" | "failed") => `Copied on the remote computer only. ${why === "too-long" ? "The message is too long for this terminal's clipboard." : "The message could not be sent to this terminal."}`,
  unsupported: (fallback: string) => `The saved copy shortcut is not supported, so ${fallback} is used instead.`,
  changeTitle: (now: string) => `Shortcut to copy Pi's last message (now ${now}). This applies after /reload.`,
  notAShortcut: (typed: string) => `${typed} is not a supported shortcut. Nothing changed.`,
  piKey: (shortcut: string) => `${shortcut} is already one of Pi's keys and cannot be used here. Nothing changed.`,
  saved: (shortcut: string) => `Copy shortcut saved as ${shortcut}. Run /reload to use it.`,
  notSaved: (file: string) => `The shortcut was not saved. Check ${file}, then try again.`,
};
