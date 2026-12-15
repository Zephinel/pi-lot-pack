/**
 * Tool sets: which tools the model may use, and how far `bash` goes. A set only takes away. It allows
 * nothing, and the permission rules still decide about every call it lets through.
 */

export type BashLimit = "all" | "read-only" | "off";

export interface ToolSet {
  name: string;
  /** The tools other than `bash`; `all` sets no limit. */
  tools: "all" | readonly string[];
  bash: BashLimit;
  /** Whether read-only commands may reach the network. On unless it says no. */
  network?: boolean;
  /** The key that switches to this set, as Pi writes keys (`ctrl+alt+r`). Applied when Pi loads extensions. */
  key?: string;
  /** The preset it was based on when it was made, which "Back to" restores. Its choices were copied. */
  from?: string;
  /** What the user tells the model while this set is in use, added to what the model is told of the set. */
  instructions?: string;
}

export const NORMAL_NAME = "normal";
export const READ_ONLY_NAME = "read-only";
export const CHAT_ONLY_NAME = "chat-only";
/** Not a set: choosing it restarts Pi without extensions. */
export const PURE_PI_NAME = "pure-pi";

export const NORMAL: ToolSet = { name: NORMAL_NAME, tools: "all", bash: "all" };
const READ_ONLY: ToolSet = { name: READ_ONLY_NAME, tools: ["read", "grep", "find", "ls"], bash: "read-only", network: true };
const CHAT_ONLY: ToolSet = { name: CHAT_ONLY_NAME, tools: [], bash: "off" };
export const PRESETS: readonly ToolSet[] = [READ_ONLY, CHAT_ONLY];

/** Whether two sets choose the same: the order of the tools does not count, and the network only for commands that read. */
export function sameChoices(one: Pick<ToolSet, "tools" | "bash" | "network">, other: Pick<ToolSet, "tools" | "bash" | "network">): boolean {
  const toolsOf = (set: Pick<ToolSet, "tools">) => (set.tools === "all" ? "all" : JSON.stringify([...set.tools].sort()));
  return toolsOf(one) === toolsOf(other) && one.bash === other.bash && (one.bash !== "read-only" || (one.network !== false) === (other.network !== false));
}

/** Whether the set takes nothing away. */
export const limits = (set: ToolSet): boolean => set.tools !== "all" || set.bash !== "all";

export const isPreset = (name: string): boolean => PRESETS.some((set) => set.name === name);

/** A name a saved set may have: not one kept for something else, and easy to type after `/toolset`. */
export const validName = (name: string): boolean => /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name) && name !== NORMAL_NAME && name !== PURE_PI_NAME;

/** A set as a file holds it; undefined when it cannot be used as it is. */
export function readSet(name: string, value: unknown): ToolSet | undefined {
  if (!validName(name) || value === null || typeof value !== "object") return undefined;
  const { tools, bash, network, key, from, instructions } = value as Record<string, unknown>;
  if (tools !== "all" && !(Array.isArray(tools) && tools.every((tool) => typeof tool === "string"))) return undefined;
  if (bash !== "all" && bash !== "read-only" && bash !== "off") return undefined;
  if (network !== undefined && typeof network !== "boolean") return undefined;
  if (key !== undefined && typeof key !== "string") return undefined;
  if (from !== undefined && typeof from !== "string") return undefined;
  if (instructions !== undefined && typeof instructions !== "string") return undefined;
  const told = instructions?.trim();
  return { name, tools, bash, ...(network === undefined ? {} : { network }), ...(key === undefined ? {} : { key }), ...(from === undefined ? {} : { from }), ...(told ? { instructions: told } : {}) };
}

/** Whether the set lets the model use this tool. `internal`: tools the set does not speak about. */
export function holds(set: ToolSet, tool: string, internal: readonly string[] = []): boolean {
  if (internal.includes(tool)) return true;
  if (tool === "bash") return set.bash !== "off";
  return set.tools === "all" || set.tools.includes(tool);
}

/**
 * The next set a key that goes round reaches. Pure Pi is not among them: it has no protection, and nobody should reach
 * it by pressing a key once too often.
 */
export function nextSet(sets: readonly ToolSet[], name: string): ToolSet {
  const round = [NORMAL, ...sets];
  return round[(round.findIndex((set) => set.name === name) + 1) % round.length]!;
}
