/**
 * What `git.state` and `git.worktree` show, read from the repository's own files: reading them runs nothing,
 * so unlike git status this needs no trusted folder. The marks are the ones git itself leaves while an operation waits.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";

import type { Words } from "./copy.ts";
import type { RepositoryFiles } from "./git.ts";

/** The most of a repository's file that is read: a path, or a number of the rebase. */
const READ_MOST = 4096;
export const repositoryFiles: RepositoryFiles = {
  kind: (path) => { try { const found = statSync(path); return found.isDirectory() ? "folder" : found.isFile() ? "file" : undefined; } catch { return undefined; } },
  // Only a regular file: a named pipe in a hostile git folder would block the read forever. Only its
  // start: the files read here are a line long, and a huge one in a folder the user does not trust would hold Pi up
  //.
  read: (path) => {
    let fd: number | undefined;
    try {
      if (!statSync(path).isFile()) return undefined;
      fd = openSync(path, "r");
      const start = Buffer.alloc(READ_MOST);
      return start.toString("utf8", 0, readSync(fd, start, 0, READ_MOST, 0));
    } catch { return undefined; } finally { if (fd !== undefined) closeSync(fd); }
  },
};

const number = (text: string | undefined) => Number.parseInt(text?.trim() ?? "", 10);

export function readRepo(gitDir: string, linked: boolean, files: RepositoryFiles, words: Words): { operation: string | undefined; worktree: string | undefined } {
  const at = (name: string) => `${gitDir.replace(/\/$/, "")}/${name}`;
  const say = words.modules.operation;
  const step = (dir: string, current: string, last: string) => {
    const [one, of] = [number(files.read(at(`${dir}/${current}`))), number(files.read(at(`${dir}/${last}`)))];
    return Number.isFinite(one) && Number.isFinite(of) && of > 0 ? say.rebase(one, of) : say.rebasing;
  };
  const operation =
    files.kind(at("rebase-merge")) === "folder" ? step("rebase-merge", "msgnum", "end")
      : files.kind(at("rebase-apply")) === "folder" ? step("rebase-apply", "next", "last")
        : files.kind(at("MERGE_HEAD")) === "file" ? say.merge
          : files.kind(at("CHERRY_PICK_HEAD")) === "file" ? say.cherryPick
            : files.kind(at("REVERT_HEAD")) === "file" ? say.revert
              : files.kind(at("BISECT_LOG")) === "file" ? say.bisect
                : undefined;
  // A linked worktree's git folder is `<common>/worktrees/<name>`.
  const worktree = linked ? /\/worktrees\/([^/]+)\/?$/.exec(gitDir)?.[1] : undefined;
  return { operation, worktree };
}
