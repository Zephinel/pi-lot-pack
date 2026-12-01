/**
 * Which commit of this package runs, for the log's line at each session start. Pi installs the package with a
 * clone. Read from the files, without starting a program; never throws, and nothing is known for an install without a
 * repository or a form this does not read.
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const read = (path: string) => readFile(path, "utf8").then((text) => text.trim(), () => undefined);

/** `root`: the package's own folder, not a folder above it, which can be another project's repository. */
export async function commitOf(root: string): Promise<string | undefined> {
  try {
    const dot = join(root, ".git");
    // A worktree has a file there that says where its folder is.
    const pointer = /^gitdir: (.+)$/.exec((await read(dot)) ?? "")?.[1];
    const folder = pointer ? (isAbsolute(pointer) ? pointer : resolve(root, pointer)) : dot;
    const head = await read(join(folder, "HEAD"));
    if (!head) return undefined;
    if (COMMIT.test(head)) return head;
    const ref = /^ref: (\S+)$/.exec(head)?.[1];
    if (!ref) return undefined;
    // A worktree keeps its branches in the main repository.
    const common = await read(join(folder, "commondir"));
    const shared = common ? (isAbsolute(common) ? common : resolve(folder, common)) : folder;
    const loose = await read(join(shared, ref));
    if (loose && COMMIT.test(loose)) return loose;
    const packed = (await read(join(shared, "packed-refs"))) ?? "";
    const found = packed.split("\n").map((line) => line.split(" ")).find(([, name]) => name === ref)?.[0];
    return found && COMMIT.test(found) ? found : undefined;
  } catch { return undefined; }
}
