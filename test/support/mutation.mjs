// Whether this test process is one of Stryker's (`npm run mutation`). Its copy of the code holds Stryker's own
// counting code and strings, so a check that reads the source as text (where wording lives, file sizes, what a function
// is written as) neither holds there nor says anything about a mutant: those checks are left out of mutation runs, and
// only of them. `npm test` and `npm run check` run them as always.
export const underMutation = globalThis[Symbol.for("plp.mutationRun")] === true;
/** For `test(name, { skip: readsSource }, …)`: the reason said in Stryker's runs, nothing otherwise. */
export const readsSource = underMutation ? "reads the source as text, which Stryker's copy has changed" : false;
