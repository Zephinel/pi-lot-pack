/**
 * What has reached the model. `delivered`, every user-role message: a one-time yes ends with it, the
 * safe way round. `spoken`, the user's own: a stop and a pause of the sandbox wait for it. A message typed while the
 * model works counts when one reaches the model. No attempt is made to tell which queued message arrived: Pi's queues
 * can be emptied, retried and edited, and a mistake here only ends a stop the user has already spoken to. An extension's
 * message alone, with nothing of the user's waiting, ends nothing.
 */
interface UserMessage { role?: string; content?: unknown; timestamp?: unknown }

const textOf = (message: UserMessage) => (typeof message.content === "string" ? message.content : Array.isArray(message.content)
  ? message.content.flatMap((part: { type?: string; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n") : "");

/** How many of the extensions' messages are known by their time. */
const KEPT = 300;

export function createMessages() {
  let spoken = 0;
  let delivered = 0;
  let queued = 0;
  /** Texts extensions sent, not yet arrived; only so that the delegate is not given them as the user's words. */
  let extensions: string[] = [];
  const written = new Set<unknown>();
  return {
    spoken: () => spoken,
    delivered: () => delivered,
    input(event: { source?: string; text?: string; streamingBehavior?: string }): void {
      if (event.source === "extension") { extensions.push(event.text ?? ""); return; }
      if (event.streamingBehavior) { queued++; return; }
      spoken++;
      delivered++;
    },
    reached(message: UserMessage | undefined): void {
      if (message?.role !== "user") return;
      delivered++;
      const extension = extensions.indexOf(textOf(message));
      if (extension >= 0) {
        extensions.splice(extension, 1);
        if (message.timestamp !== undefined) {
          written.add(message.timestamp);
          // Only the latest few hundred: a Set keeps the order in which they were added.
          for (const old of written) { if (written.size <= KEPT) break; written.delete(old); }
        }
      }
      if (queued) { queued--; spoken++; }
    },
    /** What is still queued when the run ends was not delivered (an aborted run hands it back to the editor). */
    runEnded(): void { queued = 0; extensions = []; },
    fromExtension: (message: UserMessage) => message.timestamp !== undefined && written.has(message.timestamp),
  };
}
