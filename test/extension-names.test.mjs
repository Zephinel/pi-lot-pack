// Each extension has one name, a short lowercase one without `pi-` (the package already says Pi), and everything that
// names it is made from it: its folder, its npm package alone, its skill, and the title of its guide. What this does
// not check, as the code writes them in too many ways to read reliably: the prefix of its events (`<name>:...`) and the
// names of its files in the package's folder (`<name>.json`, `<name>-...`); a review looks at those.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SINGLES } from "../scripts/packages.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const ENTRY = /^\.\/extensions\/([^/]+)\/index\.ts$/;
const names = manifest.pi.extensions.map((entry) => ENTRY.exec(entry)?.[1] ?? entry);

/** The name people read: `super-footer` is Super Footer. */
const shown = (name) => name.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");

test("no extension keeps a package.json of its own: the packages are made from the root's", () => {
  for (const name of names) assert.ok(!existsSync(join(root, "extensions", name, "package.json")), `extensions/${name}/package.json`);
});

test("each extension's name is short, lowercase, and has no pi- in front", () => {
  for (const name of names) {
    assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${name}: an entry is ./extensions/<name>/index.ts, the name lowercase words joined by -`);
    assert.ok(!name.startsWith("pi-"), `${name}: the package already says Pi`);
  }
});

test("each extension alone is the npm package pi-lot-pack-<name>, one each", () => {
  assert.deepEqual(SINGLES.map((one) => one.extensions.map((entry) => ENTRY.exec(entry)?.[1])).flat().sort(), [...names].sort());
  for (const one of SINGLES) assert.equal(one.name, `pi-lot-pack-${ENTRY.exec(one.extensions[0])[1]}`);
});

test("an extension's skill has the extension's name", () => {
  for (const name of names) {
    const folder = join(root, "extensions", name, "skills");
    if (!existsSync(folder)) continue;
    assert.deepEqual(readdirSync(folder).filter((entry) => !entry.startsWith(".")), [name], `${name}: its skill folder`);
    assert.match(readFileSync(join(folder, name, "SKILL.md"), "utf8"), new RegExp(`^---\\nname: ${name}\\n`), `${name}: the skill's name`);
    assert.ok(manifest.pi.skills.includes(`./extensions/${name}/skills`), `${name}: Pi loads its skill`);
  }
});

test("each extension's guide has its name as people read it for a title", () => {
  for (const name of names) {
    const title = readFileSync(join(root, "extensions", name, "README.md"), "utf8").split("\n", 1)[0];
    assert.equal(title, `# ${shown(name)}`, `extensions/${name}/README.md`);
  }
});
