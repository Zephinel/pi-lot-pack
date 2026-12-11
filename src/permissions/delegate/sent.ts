/**
 * Everything that may be sent to the approve-for-me classifier model, item by item, with its limits. Kept free of
 * `src/redact` so startup copy can read the limits without loading the shell parser. The agreement question has one
 * line for each item, from `delegate-copy.ts`; `stateFor()` writes nothing else (a test walks what it writes).
 */
export const SENT = {
  /** The user's latest message. */
  message: { characters: 1000 },
  /** For the shell: the whole command, in one rendering, so that one masking covers what is sent. */
  command: { characters: 2000 },
  /** For a tool from an extension: where it comes from, its description and its inputs, cut. */
  extension: { value: 200, description: 300, depth: 3, items: 30 },
  /** The paths the step uses and the working folder, as placeholders; for Pi's file tools nothing else. */
  paths: { path: 200, items: 30 },
  /** The tool's name, whether it uses the network, why it is asked about and how strict the settings are. */
  call: {},
} as const;
export type SentItem = keyof typeof SENT;
