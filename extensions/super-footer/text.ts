/** Terminal escapes: color and cursor codes, and OSC sequences such as links. */
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-_]?/g;
/** Characters that move or hide text: direction marks and zero-width ones. */
const INVISIBLE = /[​-‏‪-‮⁠-⁩﻿]/g;
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;

/** Text another extension gave, as one plain line: the footer colors it itself. */
export function clean(text: string): string {
  return text.replace(ESCAPES, "").replace(INVISIBLE, "").replace(CONTROL, " ").replace(/ {2,}/g, " ").trim();
}
