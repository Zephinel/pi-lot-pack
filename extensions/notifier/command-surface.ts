import { words } from "./copy.ts";

export interface CommandSurfaceOption {
  value: string;
  description: string;
  label?: string;
  aliases?: readonly string[];
}

export interface CommandArgumentCompletion {
  value: string;
  label: string;
  description: string;
}

export interface CommandSurface {
  description: string;
  argumentHint?: string;
  usage: string;
  getArgumentCompletions(prefix?: unknown): CommandArgumentCompletion[];
  unknownArgumentUsage(args?: unknown): string;
}

export function renderCommandUsage(input: {
  commandName: string;
  options: readonly CommandSurfaceOption[];
  guidance?: readonly string[];
}): string {
  const lines = [
    words.usage(input.commandName),
    words.commandsHeading,
    ...input.options.map(
      (option) =>
        `  ${option.label ?? option.value} - ${option.description}`,
    ),
  ];
  if (input.guidance && input.guidance.length > 0) {
    lines.push("", ...input.guidance);
  }
  return lines.join("\n");
}

export function createCommandSurface(input: {
  description: string;
  argumentHint?: string;
  usage: string;
  options: readonly CommandSurfaceOption[];
}): CommandSurface {
  const getArgumentCompletions = (
    prefix: unknown = "",
  ): CommandArgumentCompletion[] => {
    const normalizedPrefix = String(prefix ?? "").trim().toLowerCase();
    return input.options
      .filter((option) =>
        matchesOptionPrefix(option, normalizedPrefix),
      )
      .map((option) => ({
        value: option.value,
        label: option.label ?? option.value,
        description: option.description,
      }));
  };

  return {
    description: input.description,
    ...(input.argumentHint ? { argumentHint: input.argumentHint } : {}),
    usage: input.usage,
    getArgumentCompletions,
    unknownArgumentUsage: () => input.usage,
  };
}

function matchesOptionPrefix(
  option: CommandSurfaceOption,
  normalizedPrefix: string,
): boolean {
  if (!normalizedPrefix) return true;
  return [option.value, ...(option.aliases ?? [])].some((candidate) =>
    candidate.toLowerCase().startsWith(normalizedPrefix),
  );
}
