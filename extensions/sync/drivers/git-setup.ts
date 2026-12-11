/**
 * Setting up a Git location: what the user typed read as a repository, the ways this computer may reach it, and which
 * of them works, checked the way the driver will use it. A way works when it reads the repository and a write check
 * does not refuse it: a push with `--dry-run` that removes a branch that is not there, which reaches the server's
 * check of who may write and changes nothing. Only a refusal that is known stops a way; a check that fails for another
 * reason (a server that does not take a dry run) lets the location be added, and its first sync says what is wrong.
 *
 * What this computer signs in with for one location (a token, a key for one repository) is kept in the target's own
 * folder, `secrets/`, readable by this user only, and never synced, written into the settings, shown or logged. The
 * driver uses it for that location only (`signInFor`).
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";

import { environment, failed, isBranchName, KEY, secretsIn, signInFor, TOKEN, URL_FILE } from "./git.ts";

export interface Repository {
  /** The URL to try first: the one typed, made whole (`owner/repo` is GitHub's). */
  readonly url: string;
  readonly kind: "https" | "ssh" | "local";
  /** The server, as typed (an SSH alias stays one); none for a folder. */
  readonly host?: string;
  /** The repository's path on the server, `owner/repo.git` on GitHub. */
  readonly path?: string;
  readonly github: boolean;
  /** A branch the typed URL names (GitHub's `/tree/<branch>`). */
  readonly branch?: string;
  /** A name for the location, from the repository's. */
  readonly name: string;
}

const lastName = (path: string): string => path.split("/").filter(Boolean).at(-1)?.replace(/\.git$/, "") ?? "";

/**
 * `text` as a repository; `"sign-in"` when it has a user name or password in it (they go in the sign-in step, never in
 * the settings); `undefined` when it is not a repository's address.
 */
export function readRepository(text: string, home = homedir()): Repository | "sign-in" | undefined {
  const typed = text.trim();
  if (!typed || /\s/.test(typed) || typed.startsWith("-")) return undefined;
  const github = (owner: string, repo: string, branch?: string): Repository => {
    const name = repo.replace(/\.git$/, "");
    return { url: `https://github.com/${owner}/${name}.git`, kind: "https", host: "github.com", path: `${owner}/${name}.git`, github: true, name, ...(branch ? { branch } : {}) };
  };
  if (/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/.test(typed) && !typed.startsWith(".")) {
    const [owner, repo] = typed.split("/") as [string, string];
    return github(owner, repo);
  }
  if (/^https?:\/\//i.test(typed)) {
    let url: URL;
    try { url = new URL(typed); } catch { return undefined; }
    if (url.username || url.password) return "sign-in";
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.hostname.toLowerCase() === "github.com" && !url.port) {
      if (parts.length < 2) return undefined;
      const named = parts[2] === "tree" && parts.length > 3 ? parts.slice(3).join("/") : undefined;
      const branch = named !== undefined && isBranchName(named) ? named : undefined;
      return github(parts[0]!, parts[1]!, branch);
    }
    const path = parts.join("/");
    if (!path) return undefined;
    return { url: typed.replace(/\/+$/, ""), kind: "https", host: url.hostname.toLowerCase(), path, github: false, name: lastName(path) };
  }
  if (/^ssh:\/\//i.test(typed)) {
    let url: URL;
    try { url = new URL(typed); } catch { return undefined; }
    const path = url.pathname.replace(/^\/+/, "");
    if (!url.hostname || !path) return undefined;
    const host = url.hostname.toLowerCase();
    return { url: typed, kind: "ssh", host, path, github: host === "github.com" || host === "ssh.github.com", name: lastName(path) };
  }
  if (/^file:\/\//i.test(typed) || typed.startsWith("/") || typed === "~" || typed.startsWith("~/")) {
    const path = typed.startsWith("~") ? join(home, typed.slice(1)) : typed;
    return { url: /^file:/i.test(path) ? path : resolve(path), kind: "local", github: false, name: lastName(path) };
  }
  // user@host:path, or host:path where host is an SSH alias. Not a Windows drive (C:\ or C:/).
  const scp = /^(?:([^@/:]+)@)?([^@/:]+):(?!\/\/)(.+)$/.exec(typed);
  if (scp && !/^[A-Za-z]$/.test(scp[2]!)) {
    const host = scp[2]!.toLowerCase();
    const path = scp[3]!.replace(/^\/+/, "");
    return { url: typed, kind: "ssh", host, path, github: host === "github.com", name: lastName(path) };
  }
  return undefined;
}

/**
 * The names in `text`, an SSH config file, that stand for one server and that Git reads as a server's name in
 * `name:path`: no pattern, no user, no port, not an option, not a drive's letter.
 */
export function sshHostNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*Host\s+(.+?)\s*$/i.exec(line);
    if (!match) continue;
    for (const name of match[1]!.split(/\s+/)) if (/^\w[\w.-]+$/.test(name) && !names.includes(name)) names.push(name);
  }
  return names;
}

/** The names in this computer's SSH config (`~/.ssh/config`, not the files it includes), without `host` itself. */
export function sshNames(host: string, home = homedir()): string[] {
  let text: string;
  try { text = readFileSync(join(home, ".ssh", "config"), "utf8"); } catch { return []; }
  return sshHostNames(text).filter((name) => name.toLowerCase() !== host);
}

/** The server that SSH would connect to for `name`: `ssh -G` says it without connecting. */
const sshServerOf = (name: string): Promise<string | undefined> => new Promise((done) => {
  execFile("ssh", ["-G", "--", name], { encoding: "utf8", timeout: 10_000 }, (error, stdout) => done(error ? undefined : /^hostname (.+)$/m.exec(stdout)?.[1]?.trim().toLowerCase()));
});

/** `ssh.github.com` is GitHub too, for SSH on port 443. */
const sameServer = (host: string): string => (host === "ssh.github.com" ? "github.com" : host);

/** The names of this computer's SSH config that SSH resolves to the server `host`, each of which may use another key. */
export async function sshAliasesOf(host: string, home = homedir(), serverOf = sshServerOf): Promise<string[]> {
  const names = sshNames(host, home);
  const servers = await Promise.all(names.map(serverOf));
  return names.filter((_name, at) => servers[at] !== undefined && sameServer(servers[at]) === sameServer(host));
}

/** Whether `host` is a name of this computer's SSH config for another server, not a server's own name with settings there. */
export async function isSshAlias(host: string, home = homedir(), serverOf = sshServerOf): Promise<boolean> {
  const name = sshNames("", home).find((one) => one.toLowerCase() === host);
  const server = name === undefined ? undefined : await serverOf(name);
  return server !== undefined && server !== host;
}

/**
 * The URLs of `repository` through `name`, a name of this computer's SSH config that the user chose: with `git` on
 * GitHub, which takes no other user name; elsewhere with the one the config gives it, then with `git`.
 */
export function waysThrough(repository: Repository, name: string): string[] {
  const { url, kind, github, path = "" } = repository;
  // On a server of the user's own, a path from the root of the disk stays one.
  const fromRoot = kind === "ssh" && !github && !path.startsWith("~") && (/^ssh:\/\//i.test(url) || /^[^/:]+:\//.test(url));
  const at = `${name}:${fromRoot ? "/" : ""}${path}`;
  return github ? [`git@${at}`] : [at, `git@${at}`];
}

/**
 * The URLs to try for `repository`, in order: the one typed first (with the user's own credential helper, for
 * HTTPS), then SSH, then for GitHub SSH on port 443 (where port 22 is closed), then each SSH alias of the server.
 */
export function waysTo(repository: Repository, aliases: readonly string[]): string[] {
  const { url, kind, host, path, github } = repository;
  const ways = [url];
  if (kind !== "local" && host && path) {
    if (kind === "https") ways.push(`git@${host}:${path}`);
    if (github) ways.push(`ssh://git@ssh.github.com:443/${path}`);
    for (const alias of aliases) ways.push(`${github ? "git@" : ""}${alias}:${path}`);
    if (kind === "ssh" && github) ways.push(`https://github.com/${path.endsWith(".git") ? path : `${path}.git`}`);
  }
  return [...new Set(ways)];
}

export interface Ran { readonly code: number; readonly stdout: string; readonly stderr: string }
/** Runs git with `args` and `env`; a test gives its own. */
export type RunGit = (args: readonly string[], env: NodeJS.ProcessEnv, signal?: AbortSignal) => Promise<Ran>;

/** Runs git with no terminal, as the driver does, and says how it ended instead of failing. */
export const runGit: RunGit = (args, env, signal) => new Promise((done) => {
  const child = spawn("git", args, { env, detached: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...(signal ? { signal } : {}) });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
  child.on("error", (error) => done({ code: -1, stdout: "", stderr: String(error) }));
  child.on("close", (code) => done({ code: code ?? -1, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
});

/** A refusal to write, as git says it from GitHub, GitLab, Gitea and others: no right to write, or no sign-in. */
const REFUSED = /Permission to .* denied|denied to |correct access rights|could not read (Username|Password)|Authentication failed|returned error: 40[13]|Repository not found|write access|not allowed to push|access denied|HTTP 40[13]/i;

/** A way that works: its URL, and the branch the repository starts on (none in an empty repository). */
export interface Reached { readonly url: string; readonly branch?: string }

/** Why no way worked: reads but refuses writes, an unknown server key, no network, or no access (or no such repository). */
export type NotReached = "read-only" | "host-key" | "network" | "no-access";

/**
 * The first of `ways` that reads the repository and is not refused a write, each with what this computer was given
 * for the location (in `folder`) at that URL, unless `own` is false. `undefined` when it was stopped.
 */
export async function findWay(ways: readonly string[], folder: string, run: RunGit = runGit, signal?: AbortSignal, own = true): Promise<Reached | { failed: NotReached } | undefined> {
  const seen = new Set<NotReached>();
  // The dry run needs a repository to run in: the target's own, which the driver uses later.
  if (!existsSync(join(folder, "HEAD"))) {
    mkdirSync(folder, { recursive: true });
    await run(["init", "--bare", "--quiet", folder], environment(), signal);
  }
  // A check gives up on a server that does not answer, and asks nothing, unless this computer has an SSH command of
  // its own (kept as it is). The driver itself waits as SSH does.
  const ownSsh = process.env.GIT_SSH_COMMAND || process.env.GIT_SSH || (await run(["--git-dir", folder, "config", "--get", "core.sshCommand"], environment(), signal)).stdout.trim();
  const briefly = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
    const ssh = env.GIT_SSH_COMMAND ?? (ownSsh ? undefined : "ssh");
    return ssh && (ssh === "ssh" || ssh.startsWith("ssh -i ")) ? { ...env, GIT_SSH_COMMAND: `${ssh} -o ConnectTimeout=10 -o BatchMode=yes` } : env;
  };
  for (const url of ways) {
    if (signal?.aborted) return undefined;
    const given = signInFor(url, folder, own);
    const reach = { args: given.args, env: briefly(given.env) };
    const read = await run([...reach.args, "ls-remote", "--symref", url, "HEAD"], reach.env, signal);
    if (signal?.aborted) return undefined;
    if (read.code !== 0) {
      seen.add(/Host key verification failed/i.test(read.stderr) ? "host-key" : failed(read.stderr, false).code === "NETWORK" ? "network" : "no-access");
      continue;
    }
    const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(read.stdout)?.[1];
    const write = await run([...reach.args, "--git-dir", folder, "push", "--dry-run", "--porcelain", url, `:refs/heads/pi-lot-pack-check-${randomUUID().slice(0, 8)}`], reach.env, signal);
    if (signal?.aborted) return undefined;
    if (write.code !== 0 && REFUSED.test(write.stderr)) { seen.add("read-only"); continue; }
    return { url, ...(branch ? { branch } : {}) };
  }
  const order: NotReached[] = ["read-only", "host-key", "no-access", "network"];
  return { failed: order.find((one) => seen.has(one)) ?? "no-access" };
}

/** Writes `content` to `file` in the secrets folder, readable by this user only, whole or not at all. */
function writeSecret(folder: string, name: string, content: string | Buffer): void {
  const secrets = secretsIn(folder);
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  chmodSync(secrets, 0o700);
  const file = join(secrets, name);
  const unfinished = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(unfinished, content, { flag: "wx", mode: 0o600 });
    renameSync(unfinished, file);
  } finally { rmSync(unfinished, { force: true }); }
}

/** Whether `text` can be a token or a user name: one line of visible characters. */
export const oneLine = (text: string): boolean => /^[\x21-\x7e]+$/.test(text);

/** The location's one sign-in: `name` (a token or a key) for `url`; the other kind goes. */
function givenFor(folder: string, url: string, name: string): void {
  for (const other of [TOKEN, KEY, `${KEY}.pub`]) if (!other.startsWith(name)) rmSync(join(secretsIn(folder), other), { force: true });
  writeSecret(folder, URL_FILE, url);
}

/** Keeps `token` (and the user name it goes with) for the location whose folder is `folder`, at `url`. */
export function saveToken(folder: string, url: string, username: string, token: string): void {
  if (!oneLine(username) || !oneLine(token)) throw new Error("not one line");
  writeSecret(folder, TOKEN, `username=${username}\npassword=${token}\n`);
  givenFor(folder, url, TOKEN);
}

/** Forgets what the location signs in with: it signs in as this computer does in a terminal. */
export const forgetSignIn = (folder: string): void => rmSync(secretsIn(folder), { recursive: true, force: true });

/**
 * What the location whose folder is `folder` signs in with now, and the way to put it back: a token or a key that a
 * sign-in tried and that was not accepted must not take the place of a way that worked.
 */
export function keepSignIn(folder: string): () => void {
  const kept = [TOKEN, KEY, `${KEY}.pub`, URL_FILE].map((name): [string, Buffer | undefined] => {
    try { return [name, readFileSync(join(secretsIn(folder), name))]; } catch { return [name, undefined]; }
  });
  return () => {
    for (const [name, content] of kept) {
      if (content === undefined) rmSync(join(secretsIn(folder), name), { force: true });
      else writeSecret(folder, name, content);
    }
  };
}

/**
 * The public half of a new key for the location, for `url`: an ed25519 key with no passphrase (a sync at the start of
 * Pi has nobody to type one), for this repository only. A key made before is replaced, so that one that was removed
 * from the repository, or seen by someone, is not given again. `undefined` when `ssh-keygen` is not there.
 */
export async function newKey(folder: string, url: string, label: string, signal?: AbortSignal): Promise<string | undefined> {
  const key = join(secretsIn(folder), KEY);
  mkdirSync(secretsIn(folder), { recursive: true, mode: 0o700 });
  chmodSync(secretsIn(folder), 0o700);
  rmSync(key, { force: true });
  rmSync(`${key}.pub`, { force: true });
  const made = await new Promise<boolean>((done) => {
    const child = spawn("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `pi-lot-pack sync ${label} (${hostname()})`, "-f", key], { stdio: "ignore", windowsHide: true, ...(signal ? { signal } : {}) });
    child.on("error", () => done(false));
    child.on("close", (code) => done(code === 0));
  });
  let pub: string | undefined;
  try { pub = made ? readFileSync(`${key}.pub`, "utf8").trim() : undefined; } catch { /* none */ }
  if (!pub) { rmSync(key, { force: true }); rmSync(`${key}.pub`, { force: true }); return undefined; }
  givenFor(folder, url, KEY);
  return pub;
}

/** The SSH form of `repository` that a key signs in with: `git@host:path`. */
export const sshUrlOf = (repository: Repository): string | undefined => (repository.kind === "ssh" ? repository.url : repository.host && repository.path ? `git@${repository.host}:${repository.path}` : undefined);

/**
 * The HTTPS form of `repository` that a token signs in with: as typed, or from an SSH address whose server has a name
 * with a dot (`git@gitlab.com:team/pi.git`). An alias with a dot looks the same here: the caller asks `isSshAlias`.
 */
export function httpsUrlOf(repository: Repository): string | undefined {
  if (repository.kind === "https") return repository.url;
  if (repository.kind !== "ssh" || !repository.path) return undefined;
  if (repository.github) return `https://github.com/${repository.path}`;
  return repository.host?.includes(".") && !/^ssh:\/\/[^/]*:\d+\//i.test(repository.url) ? `https://${repository.host}/${repository.path}` : undefined;
}

/** `owner` and `repo` of a GitHub repository. */
const ownerAndName = (repository: Repository): [string, string] | undefined => {
  const [owner, name] = (repository.path ?? "").replace(/\.git$/, "").split("/");
  return repository.github && owner && name ? [owner, name] : undefined;
};

/**
 * GitHub's page that makes a token, filled in for this repository's owner, with the right to read and write its
 * files: the user picks the repository there, and signs in to GitHub (with two-step sign-in, if it is on) there.
 */
export function tokenPage(repository: Repository): string | undefined {
  const named = ownerAndName(repository);
  if (!named) return undefined;
  const query = new URLSearchParams({ name: `Pi sync ${named[1]} (${hostname().split(".")[0]})`, description: "Sync of Pi's settings (Pi-lot Pack)", target_name: named[0], expires_in: "90", contents: "write" });
  return `https://github.com/settings/personal-access-tokens/new?${query}`;
}

/** GitHub's page that adds a key to this repository alone. */
export function keyPage(repository: Repository): string | undefined {
  const named = ownerAndName(repository);
  return named ? `https://github.com/${named[0]}/${named[1]}/settings/keys/new` : undefined;
}

/** The command that connects to the server once, in a terminal, where SSH asks whether to trust its key. */
export function firstConnect(url: string): string {
  const port = /^ssh:\/\/[^/]*:(\d+)\//i.exec(url)?.[1];
  const host = /^ssh:\/\/([^/:]+)/i.exec(url)?.[1] ?? /^([^/:]+):/.exec(url)?.[1] ?? url;
  return `ssh -T ${port ? `-p ${port} ` : ""}${host}`;
}
