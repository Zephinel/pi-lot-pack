/** A note of the user's to Pi in the chat, in the colors of Pi's own box for an extension's message, under a title of its own. */
import type { MessageRenderer } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";

/** Control characters, which would reach the terminal as they are; not the line ends. */
const plain = (text: string) => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");

/** What the chat shows of a note: what it is about, a line each, and the note. Sent with it, so that the text the model reads can take any form. */
export interface NoteDetails { about: readonly string[]; note: string }

const isDetails = (value: unknown): value is NoteDetails => {
  const details = value as Partial<NoteDetails> | null | undefined;
  return typeof details?.note === "string" && Array.isArray(details.about) && details.about.every((line) => typeof line === "string");
};

/** A message without such details is left to Pi. */
export const noteRenderer = (title: string): MessageRenderer => (message, options, theme) => {
  if (!isDetails(message.details)) return undefined;
  const box = new Box(options.outputPad, 1, (line) => theme.bg("customMessageBg", line));
  box.addChild(new Text(theme.fg("customMessageLabel", theme.bold(title)), 0, 0));
  if (message.details.about.length) box.addChild(new Text(theme.fg("muted", plain(message.details.about.join("\n"))), 0, 0));
  box.addChild(new Text(theme.fg("customMessageText", plain(message.details.note)), 0, 0));
  return box;
};
