/**
 * A target that is a branch of a Git repository, through the `git` program of this computer. Git signs in as it does in
 * a terminal (SSH keys, a credential helper), or with what this computer was given for this location only, kept in the
 * target's own folder (`secrets/`, see `signInFor`): a token, or a key for this repository. A bare copy of the branch is
 * kept in the target's own folder. A file's revision is its blob id. A batch is one commit on the branch as it was last
 * read, pushed only while the branch is still the commit read (or still not there): a push that is refused because
 * another computer pushed in between, or deleted the branch, changes nothing and is `PRECONDITION_FAILED`.
 *
 * A branch this copy has read once is known (its ref stays in the copy): when it is gone from the repository, the
 * target is `GONE`, never an empty target whose first write would make the branch again. A branch never read is new, and
 * the first write makes it.
 *
 * Git is never allowed to ask anything (a passphrase, a password, a host key): a sync at the start of Pi has nobody who
 * answers, so a question would only make it wait for ever. What it would ask is a failure with its reason.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { SyncError, type Backend, type Driver, type Listed, type WriteOptions } from "../driver.ts";

const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]+(?<![./])$/;
/** Whether `name` is a branch name the sync takes. */
export const isBranchName = (name: string): boolean => BRANCH.test(name);
/** Where a branch, as last read, is kept in the bare copy: once there, the branch is known. */
const headRef = (branch: string) => `refs/sync/heads/${branch}`;

/**
 * Git without questions, in plain English, so that what it says can be read. Git runs with no terminal (see `git`), so
 * neither SSH nor a credential helper can ask on one, whatever SSH command this computer uses; nor in a window.
 */
export function environment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never", LC_ALL: "C" };
  // A repository chosen by the program that started Pi (a Git hook, a wrapper) is not the sync's.
  // In any letter case: on Windows a name is the same in every case.
  const chosen = new Set(["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE"]);
  for (const name of Object.keys(env)) if (chosen.has(name.toUpperCase())) delete env[name];
  return env;
}

/** What git said, as the error it is. A repository that this sign-in may not see reads as not found on GitHub. */
export function failed(stderr: string, cancelled: boolean): SyncError {
  if (cancelled) return new SyncError("CANCELLED");
  if (/Permission denied|Permission to .* denied|Authentication failed|could not read (Username|Password)|Host key verification failed|terminal prompts disabled|Repository not found|returned error: 40[13]/i.test(stderr)) return new SyncError("AUTH_FAILED", stderr);
  if (/Could not resolve (host|proxy)|Connection timed out|Operation timed out|Network is unreachable|Connection refused|Connection reset|Failed to connect to|Couldn't connect to server/i.test(stderr)) return new SyncError("NETWORK", stderr);
  if (/HTTP 429|Too Many Requests/i.test(stderr)) return new SyncError("RATE_LIMITED", stderr);
  return new SyncError("BACKEND", stderr);
}

interface Run { readonly stdout: Buffer; readonly stderr: string }

/** Runs git in a session of its own, which has no terminal: nothing it starts can ask a question on Pi's. */
export function git(args: readonly string[], options: { input?: Buffer | string; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {}): Promise<Run> {
  if (options.signal?.aborted) return Promise.reject(new SyncError("CANCELLED"));
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { env: options.env ?? environment(), detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], ...(options.signal ? { signal: options.signal } : {}) });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      const said = Buffer.concat(err).toString("utf8").trim();
      reject(Object.assign(failed(said || String(error.code ?? error), error.code === "ABORT_ERR" || options.signal?.aborted === true), { said }));
    });
    child.on("close", (code) => {
      const said = Buffer.concat(err).toString("utf8").trim();
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: said });
      else reject(Object.assign(failed(said, options.signal?.aborted === true), { said }));
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input);
  });
}

/** `text` in single quotes for `sh`, which runs what git is given as a helper or an SSH command. */
const quoted = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

/** The folder in a target's own folder that holds what this computer signs in with, for this location only. */
export const secretsIn = (folder: string): string => join(folder, "secrets");
/**
 * A token (`username=` and `password=` lines, as git's credential helpers say them) or a key, in `secretsIn`, and the
 * one URL it was given for (`URL_FILE`): a location signs in with it at that URL only, never at another way to the
 * same repository, which signs in as this computer does in a terminal.
 */
export const TOKEN = "token";
export const KEY = "key";
export const URL_FILE = "url";

/**
 * The options and environment of a git command that reaches `url`, with what this computer was given for it: a token
 * goes to git through a credential helper that answers only for this URL (git compares protocol, host and path) and
 * reads it from its file, so that it is never in a command line; every other helper of this computer is left out for
 * that command. A key is given to SSH alone, without the keys of this computer's agent. With neither, or with `own`
 * false, git signs in as it does in a terminal.
 */
export function signInFor(url: string, folder: string, own = true): { args: string[]; env: NodeJS.ProcessEnv } {
  const env = environment();
  const secrets = secretsIn(folder);
  let given: string | undefined;
  try { given = readFileSync(join(secrets, URL_FILE), "utf8"); } catch { /* none */ }
  if (!own || given !== url) return { args: [], env };
  const token = join(secrets, TOKEN);
  const key = join(secrets, KEY);
  if (/^https?:\/\//i.test(url) && existsSync(token)) {
    return { args: ["-c", "credential.helper=", "-c", "credential.useHttpPath=true", "-c", `credential.${url}.helper=!f() { test "$1" = get && cat ${quoted(token)}; }; f`], env };
  }
  if ((!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^ssh:\/\//i.test(url)) && existsSync(key)) {
    return { args: [], env: { ...env, GIT_SSH_COMMAND: `ssh -i ${quoted(key)} -o IdentitiesOnly=yes` } };
  }
  return { args: [], env };
}

/** An entry of the branch. Only a plain file (`plain`) is read; a link or a submodule is listed, and reads as no file. */
interface Blob { readonly sha: string; readonly size: number; readonly mode: string; readonly plain: boolean }

/** Makes the bare copy in `folder` when there is none. */
async function ready(folder: string, signal?: AbortSignal): Promise<void> {
  if (existsSync(join(folder, "HEAD"))) return;
  mkdirSync(folder, { recursive: true });
  await git(["init", "--bare", "--quiet", folder], { signal });
}

/** Whether `said` is git saying that the branch asked for is not in the repository. */
const noSuchBranch = (said: string) => /couldn't find remote ref/i.test(said);

/** The commit of `ref` in the copy in `folder`; none when it is not there. */
async function commitOf(folder: string, ref: string, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted) throw new SyncError("CANCELLED");
  if (!existsSync(join(folder, "HEAD"))) return undefined;
  try { return (await git(["--git-dir", folder, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { signal })).stdout.toString("utf8").trim() || undefined; } catch (error) {
    if (signal?.aborted || (error instanceof SyncError && error.code === "CANCELLED")) throw error;
    return undefined;
  }
}

/**
 * Reads `branch` of the repository at `url` into the copy in `folder`, so that it is known; its commit, or `missing`
 * when the repository has no such branch. A known branch that is missing stays known.
 */
async function fetchInto(url: string, folder: string, branch: string, signal?: AbortSignal): Promise<string | "missing"> {
  await ready(folder, signal);
  const reach = signInFor(url, folder);
  try {
    await git([...reach.args, "--git-dir", folder, "fetch", "--no-tags", "--quiet", url, `+refs/heads/${branch}:${headRef(branch)}`], { env: reach.env, signal });
  } catch (error) {
    if (noSuchBranch((error as { said?: string }).said ?? "")) return "missing";
    throw error;
  }
  return (await commitOf(folder, headRef(branch), signal))!;
}

function make(url: string, branch: string, folder: string): Backend {
  const dir = ["--git-dir", folder];
  /** The branch as last read: its commit (`null` when it has none yet) and its files. `undefined` until read. */
  let read: { head: string | null; tree: Map<string, Blob> } | undefined;
  let staged: Map<string, { sha: string } | null> | undefined;

  const treeOf = async (head: string | null, signal?: AbortSignal): Promise<Map<string, Blob>> => {
    const tree = new Map<string, Blob>();
    if (!head) return tree;
    const { stdout } = await git([...dir, "ls-tree", "-r", "-l", "-z", "--full-tree", head], { signal });
    for (const line of stdout.toString("utf8").split("\0")) {
      const match = /^(\d+) (\w+) ([0-9a-f]+) +(-|\d+)\t(.+)$/s.exec(line);
      if (!match) continue;
      const [, mode, type, sha, size, key] = match as unknown as [string, string, string, string, string, string];
      tree.set(key, { sha, size: size === "-" ? 0 : Number(size), mode, plain: type === "blob" && (mode === "100644" || mode === "100755") });
    }
    return tree;
  };

  /** Reads the branch again: a branch not there yet is an empty target, one that was there and is gone is `GONE`. */
  const refresh = async (signal?: AbortSignal) => {
    const known = await commitOf(folder, headRef(branch), signal);
    const fetched = await fetchInto(url, folder, branch, signal);
    if (fetched === "missing" && known) { read = undefined; throw new SyncError("GONE"); }
    const head = fetched === "missing" ? null : fetched;
    read = { head, tree: await treeOf(head, signal) };
    return read;
  };
  const current = async (signal?: AbortSignal) => read ?? refresh(signal);

  const check = async (key: string, expected: string | null | undefined, signal?: AbortSignal) => {
    if (expected === undefined) return;
    if (((await current(signal)).tree.get(key)?.sha ?? null) !== expected) throw new SyncError("PRECONDITION_FAILED");
  };

  /** The environment of a commit: this computer's Git identity, or a plain one where it has none. */
  const committer = async (signal?: AbortSignal): Promise<NodeJS.ProcessEnv> => {
    try { await git(["var", "GIT_COMMITTER_IDENT"], { signal }); return environment(); } catch (error) {
      if (signal?.aborted || (error instanceof SyncError && error.code === "CANCELLED")) throw error;
      return { ...environment(), GIT_AUTHOR_NAME: "pi-lot-pack-sync", GIT_AUTHOR_EMAIL: "sync@pi-lot-pack.invalid", GIT_COMMITTER_NAME: "pi-lot-pack-sync", GIT_COMMITTER_EMAIL: "sync@pi-lot-pack.invalid" };
    }
  };

  const commit = async (message: string, signal?: AbortSignal): Promise<Map<string, string>> => {
    const changes = staged ?? new Map();
    staged = undefined;
    const revs = new Map<string, string>();
    if (!changes.size) return revs;
    const { head, tree: before } = await current(signal);
    // A file that runs stays one that runs; a removal names no object, in the length of the repository's object names.
    const none = "0".repeat(head?.length ?? 40);
    const index = join(folder, `sync-index-${randomUUID()}`);
    const env = { ...(await committer(signal)), GIT_INDEX_FILE: index };
    try {
      await git([...dir, "read-tree", ...(head ? [head] : ["--empty"])], { env, signal });
      const lines = [...changes].map(([key, blob]) => (blob ? `${before.get(key)?.mode === "100755" ? "100755" : "100644"} ${blob.sha}\t${key}` : `0 ${none}\t${key}`));
      await git([...dir, "update-index", "-z", "--index-info"], { env, input: `${lines.join("\0")}\0`, signal });
      const tree = (await git([...dir, "write-tree"], { env, signal })).stdout.toString("utf8").trim();
      const made = (await git([...dir, "commit-tree", tree, ...(head ? ["-p", head] : []), "-m", message], { env, signal })).stdout.toString("utf8").trim();
      try {
        const reach = signInFor(url, folder);
        // Only while the branch is the commit read, or still not there: a branch deleted meanwhile is not made again.
        await git([...reach.args, ...dir, "push", "--quiet", `--force-with-lease=refs/heads/${branch}:${head ?? ""}`, url, `${made}:refs/heads/${branch}`], { env: reach.env, signal });
      } catch (error) {
        // Refused: the branch moved since it was read (it is read again before the next look at it), or the repository
        // does not take writes to it (a protected branch, a hook that declines).
        read = undefined;
        const said = (error as { said?: string }).said ?? "";
        const backend = error instanceof SyncError && error.code === "BACKEND";
        if (backend && /\[remote rejected\]|hook declined|protected branch/i.test(said)) throw new SyncError("REJECTED", said);
        const refused = backend && /\[rejected\]|non-fast-forward|fetch first|stale info/i.test(said);
        throw refused ? new SyncError("PRECONDITION_FAILED", said) : error;
      }
      await git([...dir, "update-ref", headRef(branch), made], { signal });
      read = { head: made, tree: await treeOf(made, signal) };
      for (const [key, blob] of changes) if (blob) revs.set(key, blob.sha);
      return revs;
    } finally {
      rmSync(index, { force: true });
    }
  };

  const stage = async (key: string, blob: { sha: string } | null, options: WriteOptions, alone: boolean) => {
    await check(key, options.expected, options.signal);
    (staged ??= new Map()).set(key, blob);
    if (alone) await commit(blob ? `sync: ${key}` : `sync: remove ${key}`, options.signal);
  };

  const wrap = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); } catch (error) {
      if (error instanceof SyncError) throw error;
      throw new SyncError("BACKEND", String(error));
    }
  };

  let batching = false;
  return {
    reliableRev: true,
    async testConnection(signal) {
      try {
        const reach = signInFor(url, folder);
        await git([...reach.args, "ls-remote", "--quiet", url, `refs/heads/${branch}`], { env: reach.env, signal });
        return { ok: true };
      } catch (error) {
        return { ok: false, code: error instanceof SyncError ? error.code : "BACKEND" };
      }
    },
    list: (prefix, signal) => wrap(async () => {
      const { tree } = await refresh(signal);
      const listed: Listed[] = [];
      for (const [key, blob] of tree) if (!prefix || key === prefix || key.startsWith(`${prefix}/`)) listed.push({ key, size: blob.size, rev: blob.sha });
      return listed;
    }),
    get: (key, signal) => wrap(async () => {
      const blob = (await current(signal)).tree.get(key);
      if (!blob?.plain) return null;
      const { stdout } = await git([...dir, "cat-file", "blob", blob.sha], { signal });
      return { bytes: new Uint8Array(stdout), rev: blob.sha };
    }),
    put: (key, bytes, options = {}) => wrap(async () => {
      await ready(folder, options.signal);
      const sha = (await git([...dir, "hash-object", "-w", "--stdin"], { input: Buffer.from(bytes), signal: options.signal })).stdout.toString("utf8").trim();
      await stage(key, { sha }, options, !batching);
      return { rev: sha };
    }),
    delete: (key, options = {}) => wrap(() => stage(key, null, options, !batching)),
    async beginBatch() { batching = true; staged = undefined; },
    commitBatch: (message, signal) => wrap(async () => {
      try { return await commit(message, signal); } finally { batching = false; }
    }),
    async abortBatch() { batching = false; staged = undefined; },
  };
}

/** The branches of a repository: each by its name and commit, and the one it starts on, when it says. */
export interface Branches {
  readonly branches: readonly { readonly name: string; readonly commit: string }[];
  readonly default?: string;
  /** How many branches have names that the sync does not take, which are not in `branches`. */
  readonly others: number;
}

/** Every branch of the repository at `url`, whatever its name, and the one it starts on, read with what this computer signs in to it with (`folder`). */
async function readHeads(url: string, folder: string, signal?: AbortSignal): Promise<{ all: { name: string; commit: string }[]; named?: string }> {
  const reach = signInFor(url, folder);
  const { stdout } = await git([...reach.args, "ls-remote", "--symref", url, "HEAD", "refs/heads/*"], { env: reach.env, signal });
  const text = stdout.toString("utf8");
  const named = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(text)?.[1];
  const all = [...text.matchAll(/^([0-9a-f]+)\trefs\/heads\/(\S+)$/gm)].map(([, commit, name]) => ({ name: name!, commit: commit! }));
  return { all, ...(named ? { named } : {}) };
}

/** The branches of the repository at `url` whose names the sync takes, read with what this computer signs in to it with (`folder`). */
export async function listBranches(url: string, folder: string, signal?: AbortSignal): Promise<Branches> {
  const { all, named } = await readHeads(url, folder, signal);
  const branches = all.filter((one) => isBranchName(one.name)).sort((a, b) => a.name.localeCompare(b.name));
  return { branches, ...(named ? { default: named } : {}), others: all.length - branches.length };
}

/** Whether `branch` was read into the copy in `folder` once: then a repository without it has deleted it. */
export const knownBranch = async (folder: string, branch: string, signal?: AbortSignal): Promise<boolean> => (await commitOf(folder, headRef(branch), signal)) !== undefined;

/** Reads `branch` into the copy, as a location about to sync with it does: `missing` when the repository has no such branch. */
export async function readBranch(url: string, folder: string, branch: string, signal?: AbortSignal): Promise<"read" | "missing"> {
  return (await fetchInto(url, folder, branch, signal)) === "missing" ? "missing" : "read";
}

/**
 * Whether the repository has a branch named `name`, or one whose name Git cannot have beside it (`a` and `a/b`), among
 * all its branches, also those the sync does not list: a new branch needs a name no branch has, and one there already,
 * even at the same commit, is another's.
 */
export async function nameTaken(url: string, folder: string, name: string, signal?: AbortSignal): Promise<boolean> {
  await ready(folder, signal);
  const clash = (one: string) => one === name || one.startsWith(`${name}/`) || name.startsWith(`${one}/`);
  return (await readHeads(url, folder, signal)).all.some((one) => clash(one.name));
}

/** Forgets that the copy in `folder` read the branch `name` once: asked for anew, a branch deleted since is made again. */
export async function forgetBranch(folder: string, name: string, signal?: AbortSignal): Promise<void> {
  await git(["--git-dir", folder, "update-ref", "-d", headRef(name)], { signal });
}

/**
 * Makes the branch `name` in the repository, at the commit `from` has: `taken` when a branch has that name already, or a
 * name that Git cannot have beside it (`a` and `a/b`); `missing` when `from` is gone.
 */
export async function createBranch(url: string, folder: string, from: string, name: string, signal?: AbortSignal): Promise<"created" | "taken" | "missing"> {
  const commit = await fetchInto(url, folder, from, signal);
  if (commit === "missing") return "missing";
  const reach = signInFor(url, folder);
  try {
    if (await nameTaken(url, folder, name, signal)) return "taken";
    await git([...reach.args, "--git-dir", folder, "push", "--quiet", `--force-with-lease=refs/heads/${name}:`, url, `${commit}:refs/heads/${name}`], { env: reach.env, signal });
  } catch (error) {
    const said = (error as { said?: string }).said ?? "";
    if (error instanceof SyncError && error.code === "BACKEND" && /stale info|refname conflict|cannot lock ref|already exists/i.test(said)) return "taken";
    throw error;
  }
  // Made: the copy knows it from then on. Should that fail, the next read of the branch records it all the same.
  await git(["--git-dir", folder, "update-ref", headRef(name), commit], { signal }).catch(() => undefined);
  return "created";
}

/**
 * Deletes the branch `name` from the repository, only while it is at `commit`, as it was listed: `moved` when another
 * computer wrote to it since, `gone` when it is not there any more.
 */
export async function deleteBranch(url: string, folder: string, name: string, commit: string, signal?: AbortSignal): Promise<"deleted" | "moved" | "gone"> {
  await ready(folder, signal);
  const reach = signInFor(url, folder);
  try {
    await git([...reach.args, "--git-dir", folder, "push", "--quiet", `--force-with-lease=refs/heads/${name}:${commit}`, url, `:refs/heads/${name}`], { env: reach.env, signal });
  } catch (error) {
    const said = (error as { said?: string }).said ?? "";
    if (!(error instanceof SyncError && error.code === "BACKEND")) throw error;
    if (/stale info/i.test(said)) return (await listBranches(url, folder, signal)).branches.some((one) => one.name === name) ? "moved" : "gone";
    if (/\[remote rejected\]|hook declined|protected branch|deletion of the current branch/i.test(said)) throw new SyncError("REJECTED", said);
    throw error;
  }
  await git(["--git-dir", folder, "update-ref", "-d", headRef(name)], { signal }).catch(() => undefined);
  return "deleted";
}

/**
 * Whether `url` can be given to Git as a repository's address: not empty, not read as an option, no control characters,
 * and no sign-in written into it, which would be in the settings file and in every command line.
 */
export const usableUrl = (url: unknown): url is string =>
  typeof url === "string" && url !== "" && !url.startsWith("-") && !/[\u0000-\u001f]/.test(url) && !/^https?:\/\/[^/]*@/i.test(url);

export const gitDriver: Driver = {
  apiVersion: 1,
  type: "git",
  create(options, context) {
    const { url, branch = "main" } = options;
    if (!usableUrl(url)) return "options";
    if (typeof branch !== "string" || !BRANCH.test(branch)) return "options";
    return make(url, branch, context.folder);
  },
};
