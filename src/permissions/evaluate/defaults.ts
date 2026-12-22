/** Built-in protected paths. Users extend these through the policy file; they are never weakened silently. */

/** Pi's own folder, unless Pi was told another (`PI_CODING_AGENT_DIR`): see `Rules.pi`. */
export const PI_FOLDER = "~/.pi/agent";
/** The logins Pi keeps in its folder: the providers', the MCP servers', and what an earlier Pi left behind. */
const PI_LOGINS = ["auth.json", "mcp-auth.json", "oauth.json", "oauth.json.migrated"];
const loginsIn = (piFolder: string) => PI_LOGINS.map((name) => `${piFolder}/${name}`);

export const DEFAULT_SECRETS: readonly string[] = [
  "**/.env", "**/.env.*",
  "~/.ssh", "~/.ssh/**",
  "~/.aws", "~/.aws/**",
  "~/.gnupg", "~/.gnupg/**",
  "~/.kube", "~/.kube/**",
  "~/.docker", "~/.docker/**",
  "~/.config/gh/hosts.yml",
  "~/.config/gcloud", "~/.config/gcloud/**",
  "~/.netrc", "~/.npmrc", "~/.pypirc",
  "~/.pgpass", "~/.my.cnf", "~/.git-credentials",
  ...loginsIn(PI_FOLDER),
];
/** The built-in secrets where Pi's folder is `piFolder`. `~/.pi/agent` stays one of them: another Pi may use it. */
export const builtInSecrets = (piFolder = PI_FOLDER): readonly string[] => (piFolder === PI_FOLDER ? DEFAULT_SECRETS : [...DEFAULT_SECRETS, ...loginsIn(piFolder)]);

export const DEFAULT_SECRET_EXCEPTIONS: readonly string[] = ["**/.env.example", "**/.env.sample", "**/.env.template"];

/** Written only after asking, even inside a trusted directory. `runtimeDir` is added by the caller. */
export const DEFAULT_CONFIG_PATHS: readonly string[] = [
  `${PI_FOLDER}/**`,
  "**/.pi/**",
  "**/.git/hooks/**", "**/.git/config", "**/.git/modules/**/hooks/**", "**/.git/modules/**/config", "**/.git/info/attributes",
  // Pi loads skills from here at every start, without asking whether to trust a folder; from a project's own
  // .agents/skills once the user trusted that folder in Pi.
  "~/.agents/skills/**", "**/.agents/skills/**",
  "~/.zshrc", "~/.zprofile", "~/.zshenv", "~/.bashrc", "~/.bash_profile", "~/.profile",
  "~/.config/fish/config.fish", "~/.gitconfig",
];
/** The built-in protected configuration where Pi's folder is `piFolder`. */
export const builtInConfigPaths = (piFolder = PI_FOLDER): readonly string[] => (piFolder === PI_FOLDER ? DEFAULT_CONFIG_PATHS : [...DEFAULT_CONFIG_PATHS, `${piFolder}/**`]);

/**
 * Configuration that Pi loads only from a folder the user trusted in Pi (its project-trust question): protected where
 * a folder of the user's holds it, not where only temporary folders do, so that tests and scratch work can make a
 * `.pi` there. Every other pattern is loaded without asking (git, the shells, `~/.pi/agent`) and protected
 * everywhere.
 */
export const TRUSTED_ONLY: readonly string[] = ["**/.pi/**", "**/.agents/skills/**"];
