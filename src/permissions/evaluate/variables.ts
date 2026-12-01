/**
 * Assignments: in front of a command (`CI=1 npm test`), alone (`X=1`) and with `export` and its kin. One
 * boundary for all three: a name on the whitelist with a literal value does not
 * change the judgement; any other name makes the line too involved to judge. Variables are never written out
 * either: a later `$NAME` is a variable, and the line is asked about.
 */

/**
 * Variables that decide what runs: which program (the shell's own), what every program loads (the dynamic
 * loader, interpreters), or what a program this core reads closely runs by itself: git and its whole family
 * with where it finds its config (HOME, XDG_CONFIG_*), the pager and editor git and man start, rg's config,
 * all of less's and more's. In families, since single names cannot all be listed. Set on
 * a line, they make it not followed. A value with $ or a backquote is not followed whatever the name.
 */
export const LOADS = /^(?:PATH|IFS|ENV|BASH_ENV|BASH_FUNC_\w+|SHELLOPTS|BASHOPTS|PROMPT_COMMAND|ZDOTDIR|LD_\w+|DYLD_\w+|GIT_\w+|HOME|XDG_CONFIG_HOME|XDG_CONFIG_DIRS|PAGER|MANPAGER|EDITOR|VISUAL|LESS\w*|MORE|RIPGREP_CONFIG_PATH|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|PYTHONUSERBASE|PERL5OPT|PERL5LIB|PERLLIB|RUBYOPT|RUBYLIB)$/;

/**
 * The default whitelist (Q1): names that change output, logging or mode, not which program runs or what it
 * loads. `LC_*` matches `LC_` followed by capitals and underscores. The user may remove and add names (2.1).
 */
export const DEFAULT_ASSIGNABLE: readonly string[] = [
  "LANG", "LC_*", "TZ", "NO_COLOR", "FORCE_COLOR", "CLICOLOR", "CLICOLOR_FORCE", "COLUMNS", "TERM", "CI", "NODE_ENV", "DEBUG",
  "RUST_BACKTRACE", "RUST_LOG", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE", "CARGO_TERM_COLOR",
];

/** Names that never go on the whitelist, whatever the user's list says (2.1): only a whole command can be remembered. */
/** zsh's arrays tied to PATH, CDPATH and the like: setting them changes which program runs or what loads. */
const ZSH_TIED = new Set(["path", "fpath", "cdpath", "module_path", "manpath"]);

export function neverAssignable(name: string): boolean {
  return LOADS.test(name) || ZSH_TIED.has(name) || name === "TMPDIR" || name === "GOFLAGS" || /^npm_config_/i.test(name);
}

const listed = (list: readonly string[], name: string) => list.some((entry) => (entry.endsWith("*") ? new RegExp(`^${entry.slice(0, -1)}[A-Z_]+$`).test(name) : entry === name));

/**
 * Whether an assignment leaves the judgement as it is. `list`: the whitelist in effect.
 */
export function transparentAssignment(name: string, list: readonly string[]): boolean {
  if (neverAssignable(name)) return false;
  return listed(list, name);
}
