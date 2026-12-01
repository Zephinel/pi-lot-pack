/**
 * Whether an error is the system's own text (`ENOENT: no such file or directory, open '…'`), which says nothing a user can
 * act on and has no place on the screen. Known by its code, or by its text where something wrapped it. What a model's
 * service or the sandbox package says is not this: it is meant to be read.
 */
export function fromSystem(caught: unknown): boolean {
  const code = (caught as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string" && /^E[A-Z]{2,}$/.test(code) && code !== "ERROR") return true;
  return /\b(?!ERROR\b)E[A-Z]{3,}: /.test(caught instanceof Error ? caught.message : String(caught));
}

declare const TOLD: unique symbol;
/**
 * A reason fit for the screen. A view that says why something failed takes this and not a string, so an error's text
 * cannot reach the screen without passing through `told` (a compile error otherwise), the way a Trusted Type guards a
 * sink. It leaves what others wrote to be read: "429 rate limit exceeded", "ripgrep (rg) not found".
 */
export type Told = string & { readonly [TOLD]: true };
/** Words of this extension, from a copy file. */
export const ours = (words: string): Told => words as Told;
/** The reason in `caught`, or `undefined` when there is none to show: nothing, or the system's own text. */
export function told(caught: unknown): Told | undefined {
  if (fromSystem(caught)) return undefined;
  const words = caught instanceof Error ? caught.message : typeof caught === "string" ? caught : undefined;
  return words?.trim() ? (words as Told) : undefined;
}
