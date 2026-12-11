/**
 * Pure secret-value classification and masking rules, kept free of the shell parser so callers that only classify
 * variable names or list key forms do not pull in `unbash` at startup.
 */

export const MASK = "******";

/** Name parts that make a value a secret, and pairs of parts (envops' list, read by parts so `AUTHOR` is not `AUTH`). */
const SECRET_PARTS = ["token", "secret", "password", "passwd", "passphrase", "pwd", "credential", "credentials", "cookie", "authorization", "auth", "private", "salt", "signing", "dsn", "apikey", "accesskey"];
const SECRET_PAIRS = [["api", "key"], ["access", "key"], ["secret", "key"], ["client", "secret"], ["auth", "token"]];
/** Whole names: envops reads `PWD` anywhere in a name, so the shell's `OLDPWD` stays out of the sandbox as before. */
const SECRET_WORDS = ["pgpassword", "oldpwd"];
/** A name that ends in one of these is plain configuration (envops' list, with a few more found in real commands). */
const PLAIN_ENDINGS = ["url", "uri", "endpoint", "host", "port", "domain", "path", "file", "dir", "name", "version", "region", "mode", "telemetry", "tracing", "enabled", "timeout", "ttl", "type", "method", "provider"];
/** How a known key starts (envops). */
const KEY_START = /^(?:sk-|sk_|pk_|rk_|ghp_|gho_|ghs_|github_pat_|glpat-|xox[baprs]-|AKIA[0-9A-Z]|eyJ[A-Za-z0-9_-]+\.)/;
/** A long run of letters and digits, random when it mixes both with high entropy (envops). */
export const RUN = /[A-Za-z0-9]{20,}/g;
const ENTROPY = 3.5;

/** Keys in the common forms of their services, whole (gitleaks' rules); nothing looser, no entropy rule. */
export const FORMS = {
  github: /\bgh[pousr]_[0-9a-zA-Z]{36}\b/g,
  githubToken: /\bgithub_pat_\w{82}\b/g,
  aws: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/g,
  anthropic: /\bsk-ant-(?:api03|admin01)-[a-zA-Z0-9_-]{93}AA(?![a-zA-Z0-9_-])/g,
  openai: /\bsk-(?:(?:proj|svcacct|admin)-(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})|[a-zA-Z0-9]{20}T3BlbkFJ[a-zA-Z0-9]{20})(?![A-Za-z0-9_-])/g,
  slack: /\bxox(?:b-[0-9]{10,13}-[0-9]{10,13}[a-zA-Z0-9-]*|[pe](?:-[0-9]{10,13}){3}-[a-zA-Z0-9-]{28,34})/g,
  jwt: /\bey[a-zA-Z0-9]{17,}\.ey[a-zA-Z0-9/_-]{17,}\.(?:[a-zA-Z0-9/_-]{10,}={0,2})?/g,
  // To its end line; a key cut before it, only its first line and the lines of key that follow (a search
  // for the first line alone is no key, and what runs after it stays).
  privateKey: /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----/gi,
  privateKeyCut: /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----(?:\r?\n[A-Za-z0-9+/=]{16,})+/gi,
} as const;
export type FormKey = keyof typeof FORMS;
export const FORM_KEYS = Object.keys(FORMS) as FormKey[];
/** A web address; its password and random-looking runs are hidden, its scheme, host and port stay (envops). */
export const URL = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s'"<>`]+/gi;
/** An authorization scheme before its token: the scheme stays. */
export const SCHEME = /^(?:bearer|basic|token|bot)[ \t]+/i;
/** A line of settings: `NAME=value`, `name: value`, `name = value`, also after `export` or a list's `- `. */
export const LINE = /^([ \t]*(?:export[ \t]+|-[ \t]+)?)(["']?)([A-Za-z_][\w.-]*)\2([ \t]*(?:=|:(?!\/\/))[ \t]*)(.*)$/;

/** Everything that decides what is hidden, as data, for a fingerprint of it. */
export const RULES = {
  SECRET_PARTS, SECRET_PAIRS, SECRET_WORDS, PLAIN_ENDINGS, MASK, ENTROPY,
  patterns: [...Object.entries(FORMS), ["keyStart", KEY_START], ["run", RUN], ["url", URL], ["scheme", SCHEME], ["line", LINE], ["wholeUrl", /^([a-z][a-z0-9+.-]{0,31}:\/\/)(?:([^/@\s]+)@)?([^/?#\s]*)(.*)$/i]].map(([key, rule]) => [key, String(rule)]),
};

const partsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.\-\s]+/).filter(Boolean);
/** Whether a name, of a variable, a setting, a header or an input, holds a secret (`SECRET_KEY_BASE`, not `BETTER_AUTH_URL`). */
export function secretName(name: string): boolean {
  if (SECRET_WORDS.includes(name.toLowerCase())) return true;
  const parts = partsOf(name);
  if (!parts.length || PLAIN_ENDINGS.includes(parts.at(-1)!)) return false;
  return parts.some((part) => SECRET_PARTS.includes(part)) || parts.some((part, index) => SECRET_PAIRS.some(([a, b]) => part === a && parts[index + 1] === b));
}
/** Whether an option followed by its value takes a secret: by its last part, so `--password-stdin` and `--auth-type` do not. */
export function secretOption(name: string): boolean {
  const parts = partsOf(name);
  const last = parts.at(-1);
  return last !== undefined && (SECRET_PARTS.includes(last) || SECRET_PAIRS.some(([a, b]) => b === last && parts.at(-2) === a));
}
const entropy = (text: string) => { const counts = new Map<string, number>(); for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1); let e = 0; for (const n of counts.values()) { const p = n / text.length; e -= p * Math.log2(p); } return e; };
export const random = (run: string) => /\d/.test(run) && /[A-Za-z]/.test(run) && entropy(run) >= ENTROPY;
/** A reference to a variable or a command's output, in a text that a shell or a tool reads still, is no secret. */
export const reference = (value: string) => /^\$/.test(value);
const WHOLE_URL = /^([a-z][a-z0-9+.-]{0,31}:\/\/)(?:([^/@\s]+)@)?([^/?#\s]*)(.*)$/i;
const randomIn = (text: string) => [...text.matchAll(RUN)].some(([run]) => random(run!));
/**
 * Why a value given to a name is a secret, if it is, in envops' order (`looks_like_secret`, `display_value`): a web
 * address only for its password or a random run after its host; then a value that starts like a known key, a name that
 * says so (a password of digits too), or a random-looking value. `random` is no secret the user set by name (a tool's
 * own state, such as mise's `__MISE_DIFF`).
 */
export function secretKind(name: string, value: string, evaluated = false): "url" | "token" | "name" | "random" | undefined {
  // An environment variable's value is the text itself: a `$` in it was never a reference.
  if (!value || (!evaluated && reference(value))) return undefined;
  const url = WHOLE_URL.exec(value);
  if (url) return (url[2] !== undefined && url[2].includes(":")) || randomIn(url[4] ?? "") ? "url" : undefined;
  if (KEY_START.test(value)) return "token";
  if (secretName(name)) return "name";
  if (/^\d+$/.test(value)) return undefined;
  return randomIn(value) ? "random" : undefined;
}
/** Whether a value is hidden as a whole: a web address is not, only its secret parts are (`formEdits`). */
export const secretValue = (name: string, value: string) => { const kind = secretKind(name, value); return kind !== undefined && kind !== "url"; };
/** A value hidden: its scheme kept, and its first and last two characters when it is long enough (envops). */
export function mask(value: string): string {
  const scheme = SCHEME.exec(value);
  if (scheme) return scheme[0] + mask(value.slice(scheme[0].length));
  return value.length >= 12 ? `${value.slice(0, 2)}${MASK}${value.slice(-2)}` : MASK;
}
