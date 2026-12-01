// What is sent to a model never names the places of this computer: the home and project folders become placeholders,
// the user's and the machine's names go, and a long text is cut with its length said.
import assert from "node:assert/strict";
import { test } from "node:test";

import { clean } from "../../src/permissions/places.ts";

const at = { home: "/Users/kim", project: "/Users/kim/dev/app", user: "kim", host: "kims-mac" };

test("the project is replaced before home, which holds it", () => {
  assert.equal(clean("cat /Users/kim/dev/app/a.ts /Users/kim/notes.txt", at), "cat <project>/a.ts <home>/notes.txt");
});

test("a folder of one character is no place to hide: the root stays", () => {
  assert.equal(clean("ls / /etc", { ...at, home: "/", project: "/" }), "ls / /etc");
});

test("a name is replaced only as a whole word, and one shorter than three letters stays", () => {
  assert.equal(clean("kim on kims-mac, kimberly", at), "<user> on <host>, kimberly");
  assert.equal(clean("kim and kim again", at), "<user> and <user> again", "every time it is there");
  assert.equal(clean("to be or not", { ...at, user: "be", host: "or" }), "to be or not", "too short to tell from a word");
  assert.equal(clean("abc here", { ...at, user: "abc" }), "<user> here", "three letters are a name");
});

test("a name with characters a pattern would read is matched as written", () => {
  assert.equal(clean("host a.b.c and axbxc", { ...at, host: "a.b.c" }), "host <host> and axbxc");
  assert.equal(clean("user k+m and kkm", { ...at, user: "k+m" }), "user <user> and kkm");
});

test("a long text is cut, and says how long it was", () => {
  assert.equal(clean("x".repeat(600), at), `${"x".repeat(500)}<cut:600>`);
  assert.equal(clean("x".repeat(12), at, 10), `${"x".repeat(10)}<cut:12>`);
  assert.equal(clean("x".repeat(10), at, 10), "x".repeat(10), "exactly the limit is not cut");
});
