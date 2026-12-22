/**
 * What the sync asks of a target, whatever the target is. A driver makes a target from its options; the sync knows no
 * kind of target, only this contract, the one capability, and the error codes. The drivers that come with the extension
 * are written to it as any other driver would be.
 *
 * A target stores bytes by key. Every file has a revision (`rev`) that changes when its content changes; a write or a
 * delete can say which revision it expects (`null`: that the file is not there), and fails with `PRECONDITION_FAILED`,
 * changing nothing, when the target has another. A driver that can write several files as one change has `beginBatch`
 * and `commitBatch`: the writes between them are only staged, and `commitBatch` writes them all or none, failing with
 * `PRECONDITION_FAILED` when the target changed. `writeAll` is the one way the sync writes, with a batch or without.
 */

/**
 * `REJECTED`: the target refused a write that it would otherwise take, by a rule of its own (a protected branch), so
 * that trying again changes nothing; `PRECONDITION_FAILED` is a write refused because the target changed. `GONE`: the
 * target was there and is not any more (a branch that was deleted): it is not taken as an empty one, which a write would
 * make again.
 */
export type SyncErrorCode = "AUTH_FAILED" | "PRECONDITION_FAILED" | "REJECTED" | "RATE_LIMITED" | "NETWORK" | "UNSUPPORTED" | "CANCELLED" | "GONE" | "BACKEND";

/** Why a call to a target failed. `detail` is for a log, never shown: the code says what happened. */
export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly detail: string;
  constructor(code: SyncErrorCode, detail = "") {
    super(code);
    this.name = "SyncError";
    this.code = code;
    this.detail = detail;
  }
}

export interface Listed {
  /** As the target names the file: the sync makes it a clean path, or does not use it. */
  readonly key: string;
  readonly size: number;
  readonly rev: string;
}

export interface WriteOptions {
  /** The revision the file must have, or `null`: it must not be there. Left out: whatever it is. */
  readonly expected?: string | null;
  readonly signal?: AbortSignal;
}

export interface Backend {
  /** Whether the same revision means the same content, so that a file whose revision did not change is not read. */
  readonly reliableRev: boolean;
  testConnection(signal?: AbortSignal): Promise<{ ok: true } | { ok: false; code: SyncErrorCode }>;
  list(prefix?: string, signal?: AbortSignal): Promise<Listed[]>;
  get(key: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; rev: string } | null>;
  put(key: string, bytes: Uint8Array, options?: WriteOptions): Promise<{ rev?: string }>;
  delete(key: string, options?: WriteOptions): Promise<void>;
  beginBatch?(signal?: AbortSignal): Promise<void>;
  /** The revisions of the files written, once all are. */
  commitBatch?(message: string, signal?: AbortSignal): Promise<Map<string, string>>;
  abortBatch?(): Promise<void>;
  dispose?(): Promise<void>;
}

export interface DriverContext {
  /** A folder of this computer that is the target's own, for what the driver keeps between syncs. */
  readonly folder: string;
}

export interface Driver {
  readonly apiVersion: 1;
  readonly type: string;
  /** The target, or why the options do not make one (a code the settings page says in words). */
  create(options: Readonly<Record<string, unknown>>, context: DriverContext): Backend | OptionProblem;
}

/** Why a driver's options do not make a target. */
export type OptionProblem = "options";

export interface Write {
  readonly key: string;
  /** The new content, or `null` to delete the file. */
  readonly bytes: Uint8Array | null;
  readonly expected?: string | null;
}

export interface Written {
  /** The keys written or deleted. */
  readonly applied: Set<string>;
  /** The new revision of each key written. */
  readonly revs: Map<string, string>;
  /** Why the rest was not written. With a batch, nothing was. */
  readonly error?: SyncError;
}

/** `error` as a `SyncError`: one that is not is a failure of the target. */
export const asSyncError = (error: unknown): SyncError => (error instanceof SyncError ? error : new SyncError("BACKEND", error instanceof Error ? error.message : String(error)));

/**
 * Writes `writes`: as one change where the target can, and then all or none; one by one where it cannot, stopping at
 * the first that fails. Says which were written.
 */
export async function writeAll(backend: Backend, writes: readonly Write[], message: string, signal?: AbortSignal): Promise<Written> {
  const applied = new Set<string>();
  const revs = new Map<string, string>();
  const one = async (write: Write) => {
    const options = { ...(write.expected === undefined ? {} : { expected: write.expected }), ...(signal ? { signal } : {}) };
    if (write.bytes === null) { await backend.delete(write.key, options); return undefined; }
    return (await backend.put(write.key, write.bytes, options)).rev;
  };
  if (!writes.length) return { applied, revs };
  if (backend.beginBatch && backend.commitBatch) {
    try {
      await backend.beginBatch(signal);
      for (const write of writes) await one(write);
      for (const [key, rev] of await backend.commitBatch(message, signal)) revs.set(key, rev);
      for (const write of writes) applied.add(write.key);
      return { applied, revs };
    } catch (error) {
      await backend.abortBatch?.().catch(() => undefined);
      return { applied, revs, error: asSyncError(error) };
    }
  }
  for (const write of writes) {
    try {
      const rev = await one(write);
      applied.add(write.key);
      if (rev !== undefined) revs.set(write.key, rev);
    } catch (error) {
      return { applied, revs, error: asSyncError(error) };
    }
  }
  return { applied, revs };
}
