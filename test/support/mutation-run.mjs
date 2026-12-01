// Loaded first in every test process of Stryker's (`stryker.config.mjs`, `tap.nodeArgs`): marks the process as one
// (`mutation.mjs`). It no longer ends a process whose main thread is busy: it ended
// synchronous work that was still moving after 60 s, and Stryker's own limits end a mutant that blocks the thread (a
// loop it runs in, by its hit count; one outside it, by `timeoutMS`, as a Timeout, with no process left; tried with
// Stryker's tap runner).

// A mark of this process only: an environment variable went on to every process started
// from one that had it, also outside Stryker, and the checks were skipped there.
globalThis[Symbol.for("plp.mutationRun")] = true;
