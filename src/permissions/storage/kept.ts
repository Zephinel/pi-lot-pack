/**
 * What this window holds of the files it keeps: for each file, what this window knows the file holds, as it
 * last read or wrote it, and the places whose save failed. What the window decides by is the two together. As Pi keeps
 * its settings (settings-manager.ts) and as Gemini CLI keeps the rules it is told to remember (`createPolicyUpdater`):
 *
 * - A choice holds at once, and is written at once, in one synchronous step for each file: under the file's lock, only
 *   its own writes, to what the file holds then. Nothing else in this window runs meanwhile, so nothing comes between.
 *   Two windows that change the same place: the later one stands.
 * - A choice whose save failed holds for this session only, and is never written later. A read that
 *   finds the file holding something else there than this window knew before that save makes it give way: another
 *   window decided anew.
 * - Chosen from what a page showed (`shown`): when this window, having just read the files again, holds anything else
 *   at one of its places than the page showed, none of it is done; something taken away that is gone already is
 *   as good as taken away.
 *
 * A document without a file is held in memory only: what is decided there holds at once, for its session only.
 */
import { applyWrites, asSeen, notSavedOf, placeKey, save, valueAt, type NotSaved, type Part, type Write } from "./document.ts";

/**
 * How a document is kept: its file, and what goes with every save. No file: in memory only. `save`: a document saved
 * its own way, the saved settings; it returns what is saved after, or throws as `save` does.
 */
export interface Spec {
  file?: string;
  version?: true;
  also?: (document: Record<string, unknown>) => readonly Write[];
  save?: (writes: readonly Write[]) => Record<string, unknown>;
}

/** A write to one of the documents; one that is not compared with what was shown (when a session was last used) is `unguarded`. */
export interface DocumentWrite<Name extends string> { document: Name; write: Write; unguarded?: true }

/** What this window held when something was shown: given back with what was chosen from it. */
export type Seen<Name extends string> = Readonly<Record<Name, Record<string, unknown>>>;

/** What became of a change: written; not written, so it holds for this session only; or not done, as what it was chosen from changed. */
export type Outcome = "saved" | "not-saved" | "changed";
/** `saved`: the documents written, whose files this window now knows as they are. */
export interface Written<Name extends string = string> { outcome: Outcome; error?: NotSaved; saved: readonly Name[] }

/** A place whose save failed: it holds for its session, compared with what this window knew there before that save. */
interface Failed<Name extends string> { document: Name; write: Write; key: string; session: number; base: string | null }

export function createKept<Name extends string>(specs: Readonly<Record<Name, Spec>>, io: { save(part: Part): Record<string, unknown> } = { save }) {
  const names = Object.keys(specs) as Name[];
  const known = Object.fromEntries(names.map((name) => [name, {}])) as Record<Name, Record<string, unknown>>;
  let failed: Failed<Name>[] = [];
  let session = 0;
  /** Why the last save that left something failed did: said while anything of this session is left so. */
  let lastError: NotSaved | undefined;
  let views: Record<Name, Record<string, unknown>> | undefined;
  const inMemory = (name: Name) => specs[name].file === undefined;
  const view = (name: Name): Record<string, unknown> => {
    views ??= Object.fromEntries(names.map((one) => {
      const document = structuredClone(known[one]);
      // Over whatever is in the way: a choice holds for this session even where the file holds something it cannot take.
      applyWrites(document, failed.filter((item) => item.document === one && item.session === session).map((item) => item.write), true);
      return [one, document];
    })) as Record<Name, Record<string, unknown>>;
    return views[name];
  };

  /**
   * What a file holds now, as read or as a save left it: a failed place the file holds otherwise than before that save
   * gives way, as another window decided anew.
   */
  const learn = (name: Name, document: Record<string, unknown>) => {
    failed = failed.filter((item) => item.document !== name || valueAt(document, item.write) === item.base);
    known[name] = document;
    views = undefined;
  };

  return {
    /** What this window decides by, what it knows the files hold, and what to give back with a change chosen from them. */
    current() {
      const left = failed.some((item) => item.session === session);
      return {
        view,
        known: (name: Name): Record<string, unknown> => known[name],
        shown: Object.fromEntries(names.map((name) => [name, structuredClone(view(name))])) as Seen<Name>,
        /** Why something of this session is not saved, while something is not. */
        notSaved: left ? lastError ?? "other" : undefined,
      };
    },
    /** What a file holds now, read by the caller; one that could not be read is not given, and what was known stays. */
    refresh: learn,
    /**
     * A change, done at once: it holds, and each file it is about is written with only its writes. With `shown`, chosen
     * from what a page showed: when this window holds anything else at one of its places by now, none of it is done.
     */
    apply(writes: readonly DocumentWrite<Name>[], shown?: Seen<Name>): Written<Name> {
      if (shown && writes.some(({ document, write, unguarded }) => !unguarded && !asSeen(view(document), shown[document], write))) return { outcome: "changed", saved: [] };
      for (const { document, write } of writes.filter((item) => inMemory(item.document))) applyWrites(known[document], [write], true);
      let error: NotSaved | undefined;
      const saved: Name[] = [];
      for (const name of names.filter((one) => !inMemory(one))) {
        const mine = writes.filter((item) => item.document === name);
        if (!mine.length) continue;
        const keys = new Set(mine.map((item) => placeKey(name, item.write)));
        const before = known[name];
        try {
          const spec = specs[name];
          const writes = mine.map((item) => item.write);
          const after = spec.save ? spec.save(writes) : io.save({ file: spec.file!, writes, ...(spec.version ? { version: true as const } : {}), ...(spec.also ? { also: spec.also } : {}) });
          // Written: what failed at these places before is decided anew.
          failed = failed.filter((item) => !keys.has(item.key));
          learn(name, after);
          saved.push(name);
        } catch (caught) {
          error = notSavedOf(caught);
          failed = [...failed.filter((item) => !keys.has(item.key)), ...mine.map(({ write }) => ({ document: name, write, key: placeKey(name, write), session, base: valueAt(before, write) }))];
        }
      }
      views = undefined;
      if (error === undefined) return { outcome: "saved", saved };
      lastError = error;
      return { outcome: "not-saved", error, saved };
    },
    /** Another session or project: what failed held for the old one only, and no longer holds here. Memory starts empty. */
    enterSession(): void {
      session++;
      failed = [];
      for (const name of names) if (inMemory(name)) known[name] = {};
      views = undefined;
    },
  };
}

export type Kept<Name extends string> = ReturnType<typeof createKept<Name>>;
