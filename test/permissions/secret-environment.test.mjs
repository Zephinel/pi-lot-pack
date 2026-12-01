// Which variables are kept out of the sandbox (scope table 12): the rules of src/redact applied to a name and its value.
// Fast and pure: in the mutation runs' tests, where the sandbox's own file is not, for they are what tests the
// detection of random-looking values. Moved here from sandbox.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";

import { filterEnvironment } from "../../src/permissions/sandbox/environment.ts";

// Synthetic values only (scope table 8.6).
const TOKEN = "ghp_0123456789abcdefABCDEF0123456789abcd";

test("env-01..07: what envops would mask is left out of the sandbox", () => {
  const cases = [
    ["GH_TOKEN", TOKEN, true],
    ["BETTER_AUTH_URL", "https://x", false],
    ["DATABASE_URL", "postgres://u:p@h/db", true],
    ["RETRY_TIMEOUT", "30", false],
    ["FOO", "a8Kx9QmZ2pLr7Tn4Vb6W", true],
    // Random-looking means all of: 20 letters and digits in a row, both kinds in them, and spread out (entropy). Each of
    // these misses one (each was found by a mutant that survived).
    ["FOO", "a8Kx9QmZ2pLr7Tn4Vb6", false],
    ["FOO", "qWeRtYuIoPaSdFgHjKlZ", false],
    ["FOO", "39184756203948572613", false],
    ["FOO", "aaaaaaaaaa1111111111", false],
    ["FOO", "abababababab12121212", false],
    ["APIKEY", "abc", true],
    ["ACCESSKEY", "abc", true],
    ["AUTHOR_NAME", "Lee", false],
    ["SITE", "https://example.com/a/Zq8rT2mX9kLp4Vn7Bw3Y", true],
    ["SITE", "https://Zq8rT2mX9kLp4Vn7Bw3Y.example.com/", false],
    ["AUTH", "https://example.com/", false],
    ["SENTRY_DSN", "https://public@example.com/1", false],
    ["SITE", "https://example.com/#Zq8rT2mX9kLp4Vn7Bw3Y", true],
    ["PATH", "/usr/bin:/bin", false],
    ["HOME", "/homes/u", false],
    ["LANG", "en_US.UTF-8", false],
    // A name that says secret makes digits one too (a numeric password), where envops lets digits pass.
    ["MY_SECRET", "12345", true],
    ["OPENAI_KEY_FILE", "/homes/u/k", false],
    // A variable's value is its final text: a `$` in it is no reference to another.
    ["PGPASSWORD", "$SyntheticPassQ7", true],
  ];
  for (const [name, value, secret] of cases) assert.equal(filterEnvironment({ [name]: value }, { cwd: "/work/project" }).removed.includes(name), secret, `${name}=${value}`);
});

test("env-06, 06b, 07: PWD is kept only as the real working directory; put-back names come back", () => {
  const env = { PATH: "/usr/bin", PWD: "/work/project", OLDPWD: "/elsewhere", GH_TOKEN: TOKEN, KEEP: "1" };
  const plain = filterEnvironment(env, { cwd: "/work/project" });
  assert.deepEqual(Object.keys(plain.env).sort(), ["KEEP", "PATH", "PWD"]);
  assert.deepEqual(plain.removed.sort(), ["GH_TOKEN", "OLDPWD"]);
  const back = filterEnvironment(env, { cwd: "/work/project", keep: ["GH_TOKEN"] });
  assert.equal(back.env.GH_TOKEN, TOKEN);
});

test("a password whose text starts with `$` is left out, in the default mode too", () => {
  const { env, removed } = filterEnvironment({ PATH: "/usr/bin", PGPASSWORD: "$SyntheticPassQ7" }, { cwd: "/work/project", sureOnly: true });
  assert.deepEqual([Object.keys(env), removed], [["PATH"], ["PGPASSWORD"]]);
});
