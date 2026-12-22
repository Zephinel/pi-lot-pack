/**
 * A Git location's branches, as its page changes them: this computer goes to another branch, or to a new one made from
 * one, and a branch is deleted from the repository. Going to a branch changes this computer only, and syncs nothing: it
 * reads the branch first, so that a branch deleted meanwhile is said, and is known to the copy (`drivers/git.ts`), never
 * made again by the next sync. These wait for no sync to run, as changing the location's options does.
 */
import { loadConfig } from "./config.ts";
import { asSyncError, type SyncErrorCode } from "./driver.ts";
import { createBranch, deleteBranch, forgetBranch, nameTaken, readBranch, usableUrl } from "./drivers/git.ts";
import { targetFolder } from "./registry.ts";
import { retarget } from "./service.ts";
import { withRunLock } from "./run.ts";

export type Moved = "saved" | "missing" | "taken" | "busy" | "unusable" | "failed" | "not-saved" | SyncErrorCode;
export type Deleted = "deleted" | "gone" | "moved" | "current" | "busy" | "failed" | SyncErrorCode;

/** The location `id` and its Git options, or why there is none. */
const gitOf = (agentDir: string, id: string) => {
  const target = loadConfig(agentDir).config.targets[id];
  return target?.type === "git" && usableUrl(target.options.url) ? { target, url: target.options.url } : undefined;
};

/** This computer syncs with `branch` of the location `id` from its next sync: `missing` when the repository has no such branch. */
export function switchBranch(agentDir: string, id: string, branch: string, signal?: AbortSignal): Promise<Moved> {
  return locked(agentDir, async () => {
    const git = gitOf(agentDir, id);
    if (!git) return "failed";
    if ((await readBranch(git.url, targetFolder(agentDir, id), branch, signal)) === "missing") return "missing";
    // The files of another branch are not the ones this computer synced: its first sync compares both sides.
    return retarget(agentDir, id, { ...git.target.options, branch }, true);
  });
}

/**
 * Makes the branch `name` from `from` in the location `id`'s repository, and this computer syncs with it from its next
 * sync. Made from the branch it syncs with, the new one has the same files, so what this computer remembers stays.
 * `not-saved`: the branch was made, but this computer still syncs with the branch before.
 */
export function newBranch(agentDir: string, id: string, from: string, name: string, signal?: AbortSignal): Promise<Moved> {
  return locked(agentDir, async () => {
    const git = gitOf(agentDir, id);
    if (!git) return "failed";
    const made = await createBranch(git.url, targetFolder(agentDir, id), from, name, signal);
    if (made !== "created") return made;
    const saved = await retarget(agentDir, id, { ...git.target.options, branch: name }, from !== git.target.options.branch);
    return saved === "saved" ? "saved" : "not-saved";
  });
}

/**
 * This computer syncs with the new branch `name` of the location `id` from now on, and its next sync makes it with its
 * files: for when the repository has no branch to copy one from. `taken` as for `newBranch`. First the copy forgets a
 * branch of that name deleted earlier: asked for anew, it is made again, whether or not the setting is saved after.
 */
export function startBranch(agentDir: string, id: string, name: string, signal?: AbortSignal): Promise<Exclude<Moved, "missing" | "not-saved">> {
  return locked(agentDir, async () => {
    const git = gitOf(agentDir, id);
    if (!git) return "failed";
    const folder = targetFolder(agentDir, id);
    if (await nameTaken(git.url, folder, name, signal)) return "taken";
    await forgetBranch(folder, name, signal);
    return retarget(agentDir, id, { ...git.target.options, branch: name }, true);
  });
}

/**
 * Deletes the branch `name` from the location `id`'s repository, only while it is at `commit`, as it was listed:
 * `moved` when another computer wrote to it since. `current`: this computer syncs with it now, as read once no sync runs
 * (another Pi window may have gone to it since the list was read), so it is not deleted.
 */
export function removeBranch(agentDir: string, id: string, name: string, commit: string, signal?: AbortSignal): Promise<Deleted> {
  return locked(agentDir, async () => {
    const git = gitOf(agentDir, id);
    if (!git) return "failed";
    if (String(git.target.options.branch ?? "main") === name) return "current";
    return deleteBranch(git.url, targetFolder(agentDir, id), name, commit, signal);
  });
}

const locked = async <T extends string>(agentDir: string, work: () => Promise<T>): Promise<T | "busy" | SyncErrorCode> => {
  try { return await withRunLock(agentDir, work); } catch (error) { return asSyncError(error).code; }
};
