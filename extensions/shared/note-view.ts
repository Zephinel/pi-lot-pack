/** A note of the user's to Pi in the chat, in the colors of Pi's own box for an extension's message, under a title of its own. */
import type { MessageRenderer } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";

/** Control characters, which would reach the terminal as they are; not the line ends. */
const plain = (text: string) => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");

/** The message is what Pi was sent: a line that ends with what the note is about, a blank line, the note. Any other is left to Pi. */
export const noteRenderer = (title: string): MessageRenderer => (message, options, theme) => {
  const parts = typeof message.content === "string" ? /^[^\n:]*: ([^\n]*)\n\n([\s\S]+)$/.exec(message.content) : null;
  if (!parts) return undefined;
  const box = new Box(options.outputPad, 1, (line) => theme.bg("customMessageBg", line));
  box.addChild(new Text(theme.fg("customMessageLabel", theme.bold(title)), 0, 0));
  box.addChild(new Text(theme.fg("muted", plain(parts[1]!)), 0, 0));
  box.addChild(new Text(theme.fg("customMessageText", plain(parts[2]!)), 0, 0));
  return box;
};
