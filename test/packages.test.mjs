// The npm packages (scripts/packages.mjs): each one built from this tree holds every file its code imports and
// declares every package it imports, and each extension is published alone as well as in `pi-lot-pack`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SOUNDS } from "../extensions/notifier/sounds.ts";
import { absoluteLinks, buildPackages, isPrerelease, problemsOf, relativeLinks, SINGLES } from "../scripts/packages.mjs";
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
  // The notifier's adapters for this pack's extensions go only with the extension each is for.
  for (const { name, files } of built) {
    const shipped = files.filter((file) => file.startsWith("extensions/notifier/adapters/"));
    if (name === "pi-lot-pack") assert.deepEqual(shipped.sort(), ["copy-shortcut", "permissions", "super-footer", "sync", "toolsets"].map((source) => `extensions/notifier/adapters/${source}.json`), name);
    else assert.deepEqual(shipped, [], name);
  }
  // The notifier's sounds go with every package that has the notifier: its code only names them, so no import check finds them.
  for (const { name, files } of built.filter(({ files }) => files.includes("extensions/notifier/index.ts"))) {
    for (const sound of Object.values(SOUNDS).flat()) assert.ok(files.includes(`extensions/notifier/sounds/${sound}.wav`), `${name} ships ${sound}.wav`);
  }
  // The folder notes macOS's Finder leaves are in no package.
  for (const { name, files } of built) assert.deepEqual(files.filter((file) => file.endsWith(".DS_Store")), [], name);
  // The licence, and the notices of what the code started from, go with every package.
  for (const { name, folder } of built) for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) assert.ok(existsSync(join(folder, file)), `${name} ships ${file}`);
  // npm shows a Mermaid block as its code: a diagram in a README is a picture.
  for (const { name, folder } of built) assert.doesNotMatch(readFileSync(join(folder, "README.md"), "utf8"), /```mermaid/, name);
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
  const built = buildPackages(root, temporarySync("packages-"));
  const [permissions, footer] = ["pi-lot-pack-permissions", "pi-lot-pack-super-footer"].map((name) => built.find((one) => one.name === name));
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

test("npm refuses a version that was not confirmed, and a prerelease never becomes the version people get", { skip: readsSource }, () => {
  // Its real path, as Node sees a script run there: the temporary folder is behind a link on macOS.
  const tree = join(realpathSync(temporarySync("packages-")), "tree");
  // The README, licence and changelog are in `public/` in the development repository, at the root in the public one.
  for (const entry of ["extensions", "src", "public", "scripts", "README.md", "LICENSE", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md"].filter((one) => existsSync(join(root, one)))) cpSync(join(root, entry), join(tree, entry), { recursive: true });
  const version = (value) => writeFileSync(join(tree, "package.json"), JSON.stringify({ ...manifest, version: value }));
  const read = (built) => built.map(({ folder }) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")));
  const out = join(tree, "dist");
  // From a run of the script: only the release workflow, on the main branch, for the version it was asked for. Any
  // other run leaves packages npm refuses, also where an earlier one left some it would take.
  version("0.2.0");
  const names = [manifest.name, ...SINGLES.map((one) => one.name)];
  const privates = () => names.map((name) => JSON.parse(readFileSync(join(out, name, "package.json"), "utf8")).private);
  const run = (GITHUB_WORKFLOW_REF, ...args) => spawnSync(process.execPath, [join(tree, "scripts/packages.mjs"), out, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_WORKFLOW_REF } });
  const workflow = "Zephinel/pi-lot-pack/.github/workflows/release.yml@refs/heads/main";
  const released = run(workflow, "--release", "0.2.0");
  assert.equal(released.status, 0, released.stderr);
  assert.deepEqual(privates(), names.map(() => undefined));
  for (const [ref, args, status, said] of [
    [workflow, [], 0, /^$/],
    [workflow, ["--release", "0.2.1"], 1, /asked for is 0\.2\.1; package\.json has 0\.2\.0/],
    ["", ["--release", "0.2.0"], 1, /only in the release workflow/],
    [workflow.replace("main", "other"), ["--release", "0.2.0"], 1, /only in the release workflow/],
    [workflow.replace("release.yml", "ci.yml"), ["--release", "0.2.0"], 1, /only in the release workflow/],
    [workflow.replace("Zephinel", "someone"), ["--release", "0.2.0"], 1, /only in the release workflow/],
  ]) {
    buildPackages(tree, out, { confirmed: true });
    const result = run(ref, ...args);
    assert.equal(result.status, status, result.stderr);
    assert.match(result.stderr, said);
    assert.deepEqual(privates(), names.map(() => true), `${ref} ${args.join(" ")}`);
  }
  assert.match(run(workflow, "--release").stderr, /^Usage/);
  version("0.2.0-alpha.0");
  for (const one of read(buildPackages(tree, out))) assert.equal(one.private, true, one.name);
  for (const one of read(buildPackages(tree, out, { confirmed: true }))) { assert.equal(one.private, undefined, one.name); assert.deepEqual(one.publishConfig, { tag: "next" }, one.name); }
  for (const [value, pre] of [["0.2.0", false], ["0.2.0+build-1", false], ["0.2.0-alpha.0", true], ["1.0.0-rc.1+b", true]]) assert.equal(isPrerelease(value), pre, value);
  // The repository itself is no package: `npm publish` at its root would go past the question.
  assert.equal(manifest.private, true);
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

test("a badge, a picture that is a link, has both its addresses made absolute", () => {
  const blob = "https://github.com/Zephinel/pi-lot-pack/blob/main/";
  assert.equal(absoluteLinks("[![License](https://img.shields.io/a.svg)](LICENSE) [![Look](images/a.png)](docs/configuration.md#b) [a [b] c](d.md)", "README.md"),
    `[![License](https://img.shields.io/a.svg)](${blob}LICENSE) [![Look](${RAW}images/a.png)](${blob}docs/configuration.md#b) [a [b] c](${blob}d.md)`);
  assert.equal(absoluteLinks('<a href="LICENSE"><img src="images/a.png"></a>', "README.md"), `<a href="${blob}LICENSE"><img src="${RAW}images/a.png"></a>`);
});

test("no document of a package has a link that leads nowhere from where it is read", { skip: readsSource }, () => {
  const built = buildPackages(root, temporarySync("packages-"));
  for (const { name, folder, files } of built) {
    // npm shows the README on a page of its own, and people read the changelog alone: nothing relative is left in either.
    for (const file of ["README.md", "CHANGELOG.md"]) assert.deepEqual(relativeLinks(readFileSync(join(folder, file), "utf8")), [], `${name}: ${file}`);
    // Any other document can link to what comes with it.
    for (const file of files.filter((one) => one.endsWith(".md"))) for (const link of relativeLinks(readFileSync(join(folder, file), "utf8"))) {
      const target = join(folder, dirname(file), link.replace(/#.*/, ""));
      assert.ok(target.startsWith(folder) && existsSync(target), `${name}: ${file} links to ${link}`);
    }
  }
  // Every way to write a relative link is seen, and none in code or to another site.
  assert.deepEqual(relativeLinks('[a](b.md) ![c](d.png "e") [![f](https://x.y/z.svg)](LICENSE)\n[g]: h.md\n<img src="i.png"> `[j](k.md)`\n```\n[l](m.md)\n```\n[n](#o) [p](mailto:q@r.s) [t](//u.v)'), ["b.md", "d.png", "LICENSE", "h.md", "i.png"]);
  // The release script finds such a link too.
  const [first] = built;
  writeFileSync(join(first.folder, "README.md"), "[licence](LICENSE)");
  writeFileSync(join(first.folder, "CHANGELOG.md"), "[limits](docs/permissions/limits.md) [licence](LICENSE)");
  assert.deepEqual(problemsOf(first).map((problem) => problem.replace(/^[^:]*: /, "")).sort(), ["CHANGELOG.md links to docs/permissions/limits.md, which is not in the package", "README.md links to LICENSE, which the npm page cannot follow"]);
});

test("Super Footer is the first extension of pi-lot-pack, so its footer replaces Pi's before the others' session start runs", () => {
  // Pi draws its own footer, then runs each extension's session start in load order and waits for each one; a footer
  // can only be set there. Any extension loaded before Super Footer keeps Pi's footer on the screen while it works.
  assert.equal(manifest.pi.extensions[0], "./extensions/super-footer/index.ts");
});
