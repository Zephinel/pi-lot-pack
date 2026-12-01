/**
 * Pi's grep goes on without the secret files and the refused folders of the folder it searches (hard gate 1, plan line
 * 280): its glob becomes one that leaves them out, found as the judgement found them, listed again from the disk. Only a call that goes on is changed, and only what the tool receives: Pi
 * hands handlers a copy, so the model's call in the session stays as the model wrote it.
 */
import type { Catalog } from "../../src/permissions/catalog.ts";
import { searchPlan } from "../../src/permissions/evaluate/search.ts";
import { searchRules } from "../../src/permissions/evaluate/index.ts";
import { fileTool } from "../../src/permissions/evaluate/tools.ts";
import { absolutize } from "../../src/permissions/evaluate/paths.ts";
import type { Environment } from "../../src/permissions/evaluate/types.ts";
import type { RulesStore } from "../../src/permissions/rules/store.ts";
import { text } from "./copy.ts";

export interface SearchOnlyDependencies {
  catalog: Catalog;
  rules: RulesStore;
  environment: (cwd: string) => Environment;
  /** Whether the user allowed this call's unlisted search (the gate's `unseenAllowed`). Once per call. */
  unseenAllowed: (id: string) => boolean;
}

/** `judged`: the folder searched, as the judgement read it (`givePath`); the tool's own may be a `file://` address. */
export function searchOnly(event: { toolName: string; input: unknown; toolCallId: string }, cwd: string, { catalog, rules, environment, unseenAllowed }: SearchOnlyDependencies, judged?: string) {
  if (event.toolName !== "grep") return undefined;
  if (!fileTool(event.toolName, catalog.identify(event.toolName))) return undefined;
  const input = event.input as { path?: unknown; glob?: unknown };
  const env = environment(cwd);
  const searched = judged ?? (typeof input.path === "string" ? input.path : "");
  const root = absolutize(searched || ".", cwd, env);
  if (env.isDirectory?.(env.realpath(root)) !== true) return undefined;
  // With the rules the judgement used: You Shall Pass keeps only the user's own protections.
  const plan = searchPlan(root, typeof input.glob === "string" ? input.glob : undefined, searchRules(rules.current().rules), env, true);
  if (plan.kind === "hide") input.glob = plan.glob;
  if (plan.kind === "plain" || plan.kind === "hide") return undefined;
  // Not listed now: it goes on as written only where the user allowed exactly that. A file now picked was not judged.
  return plan.kind === "unseen" && unseenAllowed(event.toolCallId) ? undefined : { block: true as const, reason: text.entry.cannotJudge };
}
