import { activity } from "./activity.ts";
import { context, contextBar } from "./context.ts";
import { cost } from "./cost.ts";
import { cwd } from "./cwd.ts";
import { gitBranch, gitStatus } from "./git.ts";
import { model, thinking } from "./model.ts";
import { compactions, container, contextLeft, costRate, elapsed, gitLines, gitOperation, gitWorktree, host, messages, pr, provider, runtime, sessionId, sessionTime, speed, subscription, time, turn, version } from "./more.ts";
import { session } from "./session.ts";
import type { FooterModule } from "./types.ts";
import { cache, tokens } from "./usage.ts";

/** Every built-in module, by id. */
export const MODULES: ReadonlyMap<string, FooterModule> = new Map(
  [
    cwd, gitBranch, gitStatus, session, model, thinking, activity, context, contextBar, tokens, cache, cost,
    provider, subscription, contextLeft, compactions, costRate, speed, turn, elapsed, sessionTime, time, sessionId, messages,
    version, host, container, runtime, gitLines, gitOperation, gitWorktree, pr,
  ].map((module) => [module.id, module]),
);

/**
 * An id another extension's item may have: a dot in it, not a built-in module, and not one of the user's own
 * (`custom.`), which another extension could otherwise stand in for.
 */
export const isSegmentId = (id: string): boolean => id.includes(".") && !MODULES.has(id) && !id.startsWith("custom.") && !id.startsWith(STATUS);

/**
 * The text another extension set with `setStatus` under a key, as a module of its own: placed, moved
 * and hidden as a built-in one, though its extension knows nothing of Super Footer. Not one the protocol may send.
 */
export const STATUS = "status.";
export const statusId = (key: string): string => `${STATUS}${key}`;
export const isStatusId = (id: string): boolean => id.startsWith(STATUS) && id.length > STATUS.length;
/**
 * The permission extension's status says when tool calls are blocked or nothing is asked: it can be moved,
 * not hidden.
 */
export const ALWAYS_SHOWN: ReadonlySet<string> = new Set([statusId("permissions")]);

/** In a row of the settings: where the texts of other extensions go. */
export const OTHERS = "*";
