/**
 * What Pi's terminal hands the views of these pages, in one place (the list, the live view and
 * the decide window each wrote their own). Types only, and no UI module: only the views may import those. Whether a view
 * is drawn over what is there is the one view's to say (`screen.ts`).
 */

/** What kind of question: `dangerous` is drawn in the error color, and `dangerous` and `config` take no digits. */
export type QuestionCategory = "command" | "path" | "tool" | "dangerous" | "config";

export interface Theme { fg(color: string, text: string): string; bold(text: string): string }
/** Pi's key settings, as it hands them to a view. */
export type Keys = { matches?(data: string, name: string): boolean } | undefined;
/** Pi's `ui.custom`, for a view drawn on `S`, the part of Pi's screen the view uses. */
export interface CustomUi<S> {
  custom<T>(factory: (tui: S, theme: Theme, keybindings: Keys, done: (result: T) => void) => unknown): Promise<T>;
}
