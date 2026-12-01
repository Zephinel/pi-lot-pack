// The npm packages (scripts/packages.mjs): each one built from this tree holds every file its code imports and
// declares every package it imports, and each extension is published alone as well as in `pi-lot-pack`.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SOUNDS } from "../extensions/pi-notifier/sounds.ts";
import { absoluteLinks, buildPackages, problemsOf, SINGLES } from "../scripts/packages.mjs";
import { readsSource } from "./support/mutation.mjs";
import { temporarySync } from "./support/temporary.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const RAW = "https://raw.githubusercontent.com/Zephinel/pi-lot-pack/main/";

test("every package holds what its code imports, declares what it needs, and has its entries", { skip: readsSource }, () => {
  const built = buildPackages(root, temporarySync("packages-"));
  assert.deepEqual(built.flatMap(problemsOf), []);
  const manifests = built.map(({ folder }) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")));
  assert.deepEqual(manifests.map((one) => one.name), [manifest.name, ...SINGLES.map((one) => one.name)]);
  // The notifier's sounds go with every package that has the notifier: its code only names them, so no import check finds them.
  for (const { name, files } of built.filter(({ files }) => files.includes("extensions/pi-notifier/index.ts"))) {
    for (const sound of Object.values(SOUNDS).flat()) assert.ok(files.includes(`extensions/pi-notifier/sounds/${sound}.wav`), `${name} ships ${sound}.wav`);
  }
  // The folder notes macOS's Finder leaves are in no package.
  for (const { name, files } of built) assert.deepEqual(files.filter((file) => file.endsWith(".DS_Store")), [], name);
  // The licence, and the notices of what the code started from, go with every package.
  for (const { name, folder } of built) for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) assert.ok(existsSync(join(folder, file)), `${name} ships ${file}`);
  for (const one of manifests) {
    assert.equal(one.version, manifest.version, `${one.name} has the version of package.json`);
    assert.ok(one.keywords.includes("pi-package"), `${one.name} is listed in Pi's package gallery`);
    if (one.pi.image) assert.ok(existsSync(join(root, one.pi.image.replace(RAW, ""))), `${one.name}: its gallery picture is in the repository`);
  }
  // Every extension of pi-lot-pack is published alone, once.
  assert.deepEqual(manifests.slice(1).flatMap((one) => one.pi.extensions).sort(), [...manifest.pi.extensions].sort());
  assert.deepEqual(manifests[0].pi.extensions, manifest.pi.extensions);
});

test("a package that misses an imported file, imports from outside itself, or uses an undeclared package is found", { skip: readsSource }, () => {
  const [, permissions, footer] = buildPackages(root, temporarySync("packages-"));
  rmSync(join(footer.folder, "extensions/shared/folder.ts"));
  const missing = { ...footer, files: footer.files.filter((file) => file !== "extensions/shared/folder.ts") };
  assert.ok(problemsOf(missing).some((problem) => problem.includes("../shared/folder.ts, which is not in the package")));
  const outside = join(footer.folder, "extensions/super-footer/outside.ts");
  writeFileSync(outside, 'import { x } from "../../../elsewhere.ts";\nexport const y = x;\n');
  assert.ok(problemsOf({ ...missing, files: [...missing.files, "extensions/super-footer/outside.ts"] }).some((problem) => problem.includes("outside the package")));
  const declared = join(permissions.folder, "package.json");
  const without = JSON.parse(readFileSync(declared, "utf8"));
  delete without.dependencies.unbash;
  writeFileSync(declared, JSON.stringify(without));
  assert.ok(problemsOf(permissions).some((problem) => problem.includes("imports unbash, which the package does not declare")));
});

test("an import is read from import statements, not from a string that holds the word", () => {
  const folder = temporarySync("packages-");
  writeFileSync(join(folder, "a.ts"), [
    'import { b } from "./b.ts";',
    "import {",
    "  c,",
    '} from "./c.ts";',
    'const words = { note: "copied from " + "the source" };',
    'const later = await import("./d.ts");',
  ].join("\n"));
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "t", pi: { extensions: [] } }));
  const problems = problemsOf({ folder, files: ["a.ts"] });
  assert.deepEqual(problems.map((problem) => problem.replace(/.* imports /, "")).sort(), ["./b.ts, which is not in the package", "./c.ts, which is not in the package", "./d.ts, which is not in the package"]);
});

test("a README's relative links and pictures point into the repository on GitHub", () => {
  const text = absoluteLinks("![Looks](images/looks.webp) [settings](../../docs/super-footer/settings-page.md#undo) [top](#install) [site](https://pi.dev) <img src=\"images/a.png\">", "extensions/super-footer/README.md");
  assert.equal(text, `![Looks](${RAW}extensions/super-footer/images/looks.webp) [settings](https://github.com/Zephinel/pi-lot-pack/blob/main/docs/super-footer/settings-page.md#undo) [top](#install) [site](https://pi.dev) <img src="${RAW}extensions/super-footer/images/a.png">`);
});
