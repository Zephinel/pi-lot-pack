/**
 * Calls `stopped` when `signal` is aborted, at once when it already is: an abort event fires only once, so a dialog that
 * starts listening after it would wait for an answer nobody is asked for. Pi's own dialogs look first too. Returns what
 * stops the listening. Everything in these extensions that listens for a stop goes through here; a test checks that.
 */
export function onStop(signal: AbortSignal | undefined, stopped: () => void): () => void {
  if (!signal) return () => undefined;
  if (signal.aborted) { stopped(); return () => undefined; }
  signal.addEventListener("abort", stopped, { once: true });
  return () => signal.removeEventListener("abort", stopped);
}
