/**
 * What a tool is, for rules: its name, where it comes from and the shape of its parameters. The
 * description, annotations, install path and version are not part of it: a rule made for a tool
 * holds when its author changes what it says about itself. Of the annotations only `destructiveHint: true`
 * is read, and only to keep its questions from Approve for me.
 */
export interface ToolLike {
  name: string;
  parameters?: unknown;
  annotations?: unknown;
  sourceInfo?: { source?: string; path?: string };
}

export interface ToolIdentity {
  name: string;
  source: string;
  /** A short hash of the parameter schema. */
  schema: string;
  /** The names of its top-level parameters, to say what changed. */
  params: string[];
  parameters: unknown;
  builtin: boolean;
  /** Another extension's tool in the place of Pi's file tool of that name, with exactly its parameters. */
  fileShape?: boolean;
  /**
   * Its annotations say `destructiveHint: true`, written out: it may delete or overwrite data. Nobody checks what
   * a tool says of itself, so this only ever keeps a question from Approve for me, never allows.
   */
  destructive?: true;
}

export interface Catalog {
  /** Costs one lookup for a tool seen before; never depends on how many tools exist. */
  identify(name: string): ToolIdentity | undefined;
  invalidate(): void;
}

const ANNOTATIONS = new Set(["description", "title", "examples"]);
/** Keywords whose value maps names to schemas or lists: under them every key is a name. */
const NAME_MAPS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas", "dependentRequired", "dependencies"]);
/** Keywords whose value is data, not a schema: nothing inside is a caption. */
const DATA = new Set(["const", "default", "enum"]);

/**
 * Stable text of a schema: keys sorted. Captions (description, title, examples) are left out only
 * where they are captions, that is, directly in a schema; names and data are kept whole.
 */
function canonical(value: unknown, position: "schema" | "names" | "data" = "schema"): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item, position === "names" ? "schema" : position)).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  const record = value as Record<string, unknown>;
  const inside = (key: string) => (position === "data" ? "data" : position === "names" ? "schema" : DATA.has(key) ? "data" : NAME_MAPS.has(key) ? "names" : "schema");
  return `{${Object.keys(record).filter((key) => position !== "schema" || !ANNOTATIONS.has(key)).sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key], inside(key))}`).join(",")}}`;
}

function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return (value >>> 0).toString(16).padStart(8, "0");
}

/** The short hash of a parameter schema, as tool identities hold it. */
export const schemaHash = (parameters: unknown): string => hash(canonical(parameters ?? null));

/** Only an explicit `true`: MCP's default for a missing value is true too, and many tools leave it out. */
function destructiveHint(tool: ToolLike): boolean {
  try { return (tool.annotations as { destructiveHint?: unknown } | null | undefined)?.destructiveHint === true; } catch { return false; }
}

/**
 * `nativeSchema`: the schema hash of Pi's own tool of a name, where it has one. `own`: a tool this
 * extension put in the place of Pi's own, which is judged as Pi's (the sandbox trial's bash).
 */
export function createCatalog(getAllTools: () => readonly ToolLike[], nativeSchema?: (name: string) => string | undefined, own?: (tool: ToolLike) => boolean): Catalog {
  const known = new Map<string, ToolIdentity | undefined>();
  return {
    identify(name) {
      if (known.has(name)) return known.get(name);
      let tool: ToolLike | undefined;
      try { tool = getAllTools().find((item) => item.name === name); } catch { tool = undefined; }
      const properties = (tool?.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
      const builtin = tool?.sourceInfo?.source === "builtin" || tool?.sourceInfo?.path?.startsWith("builtin:") === true || (tool !== undefined && own?.(tool) === true);
      const schema = tool ? schemaHash(tool.parameters) : "";
      const identity = tool && {
        name, source: tool.sourceInfo?.source ?? "unknown", schema, params: Object.keys(properties ?? {}).sort(), parameters: tool.parameters, builtin,
        ...(!builtin && nativeSchema?.(name) === schema ? { fileShape: true } : {}),
        ...(destructiveHint(tool) ? { destructive: true as const } : {}),
      };
      known.set(name, identity);
      return identity;
    },
    invalidate: () => known.clear(),
  };
}
