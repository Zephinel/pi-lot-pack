// Which of Pi's sessions sync with a location, as the list of sessions changes it: a level chosen whole follows what
// comes to it later, and only the choice of the whole level makes it whole.
import assert from "node:assert/strict";
import { test } from "node:test";

import { projectState, withAll, withProjects, withSession } from "../choice.ts";

const listed = new Map([["--a--", ["--a--/1", "--a--/2"]], ["--b--", ["--b--/3"]]]);

test("all sessions, or none", () => {
  assert.equal(withAll(true), true);
  assert.deepEqual(withAll(false), { folders: [], files: [] });
});

test("from all sessions, a project left out leaves the others chosen whole; chosen again, every project is whole but new projects are not taken", () => {
  const less = withProjects(true, ["--a--"], false, listed);
  assert.deepEqual(less, { folders: ["--b--"], files: [] });
  assert.deepEqual(withProjects(less, ["--a--"], true, listed), { folders: ["--b--", "--a--"], files: [] });
});

test("a session left out of a project chosen whole leaves its other sessions listed; chosen again, the sessions are chosen one by one", () => {
  const one = withSession(true, "--a--/1", false, listed);
  assert.deepEqual(one, { folders: ["--b--"], files: ["--a--/2"] });
  assert.equal(projectState(one, "--a--", listed), 1);
  const again = withSession(one, "--a--/1", true, listed);
  assert.deepEqual(again, { folders: ["--b--"], files: ["--a--/2", "--a--/1"] });
  assert.equal(projectState(again, "--a--", listed), 2, "two of two, not the whole project");
});

test("a project chosen whole takes the place of its sessions, and left out takes them away; another project is not touched", () => {
  const first = withSession(withAll(false), "--a--/1", true, listed);
  assert.deepEqual(first, { folders: [], files: ["--a--/1"] });
  assert.deepEqual(withProjects(first, ["--a--"], true, listed), { folders: ["--a--"], files: [] });
  assert.deepEqual(withProjects(first, ["--a--"], false, listed), { folders: [], files: [] });
  assert.deepEqual(withProjects(first, ["--b--"], true, listed), { folders: ["--b--"], files: ["--a--/1"] });
  assert.equal(projectState(first, "--b--", listed), 0);
  assert.equal(projectState(true, "--b--", listed), "all");
});

test("a project not listed now, chosen before, stays chosen", () => {
  assert.deepEqual(withSession({ folders: ["--gone--"], files: [] }, "--a--/1", true, listed), { folders: ["--gone--"], files: ["--a--/1"] });
});

test("a change that changes nothing leaves the choice as it is: a whole level stays whole", () => {
  assert.equal(withProjects(true, ["--a--"], true, listed), true);
  assert.equal(withSession(true, "--a--/1", true, listed), true);
  const whole = { folders: ["--a--"], files: [] };
  assert.equal(withSession(whole, "--a--/1", true, listed), whole);
  assert.equal(withProjects(whole, ["--a--"], true, listed), whole);
  const none = withAll(false);
  assert.equal(withProjects(none, ["--a--", "--b--"], false, listed), none);
  assert.equal(withSession(none, "--a--/1", false, listed), none);
  // Part of a project is not the whole of it: choosing it whole changes it, and so does choosing none of it.
  const part = { folders: [], files: ["--a--/1"] };
  assert.deepEqual(withProjects(part, ["--a--"], true, listed), { folders: ["--a--"], files: [] });
  assert.deepEqual(withProjects(part, ["--a--"], false, listed), { folders: [], files: [] });
  // Several projects, one of them not yet whole: the others stay as they are.
  assert.deepEqual(withProjects({ folders: ["--a--"], files: [] }, ["--a--", "--b--"], true, listed), { folders: ["--a--", "--b--"], files: [] });
});
