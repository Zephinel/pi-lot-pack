/**
 * The layout editor's rules, without the screen: numbered places, one at each side of each row, rows
 * above the input box first; a module goes to the end of a place, moves along its row or into the row above or below,
 * or is put away; rows are added above or below the input box and an empty one is taken away. Pure: the browser page
 * (`web/actions.ts`) uses it and saves what it returns.
 */
import { OTHERS } from "./modules/index.ts";
import type { Row } from "./settings.ts";

/** As many rows as Pi's own footer has. */
export const MOST_ROWS = 3;

export type Side = "left" | "right";
export interface Place { readonly row: number; readonly side: Side }

/** The rows in the order they are drawn: those above the input box first. Each keeps its index in the settings. */
export const ordered = (rows: readonly Row[]): number[] =>
  [...rows.keys()].sort((a, b) => Number(Boolean(rows[b]!.above)) - Number(Boolean(rows[a]!.above)) || a - b);

/** The numbered places, 1 first: the left and the right of each row, in drawing order. */
export const placesOf = (rows: readonly Row[]): Place[] => ordered(rows).flatMap((row) => [{ row, side: "left" as const }, { row, side: "right" as const }]);

const copy = (rows: readonly Row[]): Row[] => rows.map((row) => ({ left: [...row.left], right: [...row.right], ...(row.above ? { above: true } : {}) }));
const without = (rows: Row[], name: string) => rows.map((row) => ({ ...row, left: row.left.filter((one) => one !== name), right: row.right.filter((one) => one !== name) }));

/** Where a module is, or undefined when no row places it. */
export function whereIs(rows: readonly Row[], name: string): (Place & { readonly at: number }) | undefined {
  for (const [row, value] of rows.entries()) for (const side of ["left", "right"] as const) {
    const at = value[side].indexOf(name);
    if (at >= 0) return { row, side, at };
  }
  return undefined;
}

/** The module at the end of place `number` (1 first), out of wherever it was. Undefined: there is no such place. */
export function place(rows: readonly Row[], name: string, number: number): Row[] | undefined {
  const target = placesOf(rows)[number - 1];
  if (!target) return undefined;
  const next = without(copy(rows), name);
  const row = next[target.row]!;
  next[target.row] = { ...row, [target.side]: [...row[target.side], name] };
  return next;
}

/** One step earlier (-1) or later (1) in its place. Undefined: not placed, or already at that end. */
export function nudge(rows: readonly Row[], name: string, step: -1 | 1): Row[] | undefined {
  const here = whereIs(rows, name);
  if (!here) return undefined;
  const list = [...rows[here.row]![here.side]];
  const to = here.at + step;
  if (to < 0 || to >= list.length) return undefined;
  [list[here.at], list[to]] = [list[to]!, list[here.at]!];
  const next = copy(rows);
  next[here.row] = { ...next[here.row]!, [here.side]: list };
  return next;
}

/**
 * Out of every row: listed with the modules not placed. Undefined: it was not placed, or it is `*`, which always has a
 * place: other extensions' texts, a permission notice among them, stay in view.
 */
export function putAway(rows: readonly Row[], name: string): Row[] | undefined {
  return name !== OTHERS && whereIs(rows, name) ? without(copy(rows), name) : undefined;
}

/** The rows with `*` where the footer draws other extensions' texts when no row names it: first on the right of the last row. */
export function withOthers(rows: readonly Row[]): Row[] {
  if (!rows.length || whereIs(rows, OTHERS)) return copy(rows);
  const next = copy(rows);
  const last = next.at(-1)!;
  next[next.length - 1] = { ...last, right: [OTHERS, ...last.right] };
  return next;
}

/** A new empty row, above the input box or below it. Undefined: there are as many rows as there can be. */
export function addRow(rows: readonly Row[], above: boolean): Row[] | undefined {
  if (rows.length >= MOST_ROWS) return undefined;
  return [...copy(rows), { left: [], right: [], ...(above ? { above: true } : {}) }];
}

/** The last empty row in drawing order taken away. Undefined: none is empty, or it is the only row. */
export function removeEmptyRow(rows: readonly Row[]): Row[] | undefined {
  if (rows.length <= 1) return undefined;
  const empty = ordered(rows).filter((row) => !rows[row]!.left.length && !rows[row]!.right.length).at(-1);
  if (empty === undefined) return undefined;
  return copy(rows).filter((_, at) => at !== empty);
}

/**
 * One step along its row (a row is moved along, and changed with up and down): earlier (-1) or later
 * (1) in its side, or from the end of the left side to the start of the right one and back. Undefined: not placed, or
 * at that end of the row.
 */
export function shift(rows: readonly Row[], name: string, by: -1 | 1): Row[] | undefined {
  const here = whereIs(rows, name);
  if (!here) return undefined;
  const list = rows[here.row]![here.side];
  if (here.at + by >= 0 && here.at + by < list.length) return nudge(rows, name, by);
  const across = here.side === "left" ? (by > 0 ? "right" : undefined) : by < 0 ? "left" : undefined;
  if (!across) return undefined;
  const next = without(copy(rows), name);
  const row = next[here.row]!;
  next[here.row] = { ...row, [across]: across === "right" ? [name, ...row.right] : [...row.left, name] };
  return next;
}

/**
 * Into the row drawn above (-1) or below (1), across the input box too: the same side, as far along as it was, or at the
 * end. Undefined: not placed, or there is no row that way.
 */
export function hop(rows: readonly Row[], name: string, by: -1 | 1): Row[] | undefined {
  const here = whereIs(rows, name);
  if (!here) return undefined;
  const order = ordered(rows);
  const to = order[order.indexOf(here.row) + by];
  if (to === undefined) return undefined;
  const next = without(copy(rows), name);
  const list = [...next[to]![here.side]];
  list.splice(Math.min(here.at, list.length), 0, name);
  next[to] = { ...next[to]!, [here.side]: list };
  return next;
}
