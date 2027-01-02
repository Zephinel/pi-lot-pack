// The npm packages (scripts/packages.mjs): each one built from this tree holds every file its code imports and
// declares every package it imports, and each extension is published alone as well as in `pi-lot-pack`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SOUNDS } from "../extensions/notifier/sounds.ts";
import { absoluteLinks, buildPackages, changelogFor, isPrerelease, problemsOf, relativeLinks, SINGLES } from "../scripts/packages.mjs";
import { publishedFiles } from "../scripts/public-files.mjs";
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
  // Each extension that has pages or questions of its own brings its adapter for the notifier, in every package it is in,
  // and the notifier has none of another's.
  for (const { name, files } of built) {
    const entries = files.filter((file) => /^extensions\/[^/]+\/index\.ts$/.test(file) && !file.startsWith("extensions/notifier/"));
    assert.deepEqual(files.filter((file) => file.endsWith("notifier-adapter.json")).sort(), entries.map((file) => file.replace("index.ts", "notifier-adapter.json")).sort(), name);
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

test("a changelog cut for one extension keeps what is for it and for everyone, and no heading that is left empty", () => {
  const names = ["Footer", "Sync", "Tools"];
  const text = ["# Changelog", "", "## 2.0.0", "", "### To do", "", "#### Footer", "", "- rename", "", "### Changes", "", "- for all", "", "#### Footer, Tools", "", "- both", "", "##### More", "", "- of both", "", "#### Sync", "", "- new", "", "## 1.1.0", "", "#### Tools", "", "- faster", "", "## 1.0.0", "", "First.", ""].join("\n");
  assert.equal(changelogFor(text, "Sync", names), ["# Changelog", "", "## 2.0.0", "", "### Changes", "", "- for all", "", "#### Sync", "", "- new", "", "## 1.0.0", "", "First.", ""].join("\n"));
  assert.equal(changelogFor(text, "Tools", names), ["# Changelog", "", "## 2.0.0", "", "### Changes", "", "- for all", "", "#### Footer, Tools", "", "- both", "", "##### More", "", "- of both", "", "## 1.1.0", "", "#### Tools", "", "- faster", "", "## 1.0.0", "", "First.", ""].join("\n"));
  // A heading that names no extension would be left out of every package.
  for (const wrong of ["Foter", "Footer and Tools", "Footer, Foter"]) assert.throws(() => changelogFor(`## 1.0.0\n\n#### ${wrong}\n\n- a\n`, "Sync", names), /names no extension/, wrong);
});

test("each package's changelog, which Pi shows after an update, says only what is for its extensions", { skip: readsSource }, () => {
  const built = buildPackages(root, temporarySync("packages-"));
  const top = existsSync(join(root, "public", "LICENSE")) ? join(root, "public") : root;
  const titleOf = (single) => /^# (.+)$/m.exec(readFileSync(join(root, single.readme), "utf8"))[1];
  const headings = (text) => [...text.matchAll(/^#### (.+)$/gm)].map((match) => match[1].split(", "));
  const whole = readFileSync(join(top, "CHANGELOG.md"), "utf8");
  assert.ok(headings(whole).length, "what is for one extension is under a heading with its name");
  const [all, ...singles] = built.map(({ folder }) => readFileSync(join(folder, "CHANGELOG.md"), "utf8"));
  assert.equal(all, absoluteLinks(whole, "CHANGELOG.md"), "pi-lot-pack has every extension, so it has the whole changelog");
  for (const [index, single] of SINGLES.entries()) {
    const title = titleOf(single);
    assert.deepEqual(headings(singles[index]), headings(whole).filter((names) => names.includes(title)), single.name);
  }
});

test("a package's changelog has steps for an update only where they name its extension", { skip: readsSource }, () => {
  const built = buildPackages(root, temporarySync("packages-"));
  const [whole] = built.map(({ folder }) => readFileSync(join(folder, "CHANGELOG.md"), "utf8"));
  /** Each heading of steps with what is under it before the first heading of an extension. */
  const steps = (text) => [...text.matchAll(/^### (?:To update from .+|What you need to do.*)$/gm)].map((match) => text.slice(match.index + match[0].length).split(/^#{1,4} /m)[0].trim());
  assert.ok(steps(whole).length, "the steps are under a heading that this test knows");
  // Text there goes to every package, also to one whose users have nothing to do.
  assert.deepEqual(steps(whole).filter(Boolean), []);
  for (const name of ["pi-lot-pack-copy-shortcut", "pi-lot-pack-sync"]) {
    const { folder } = built.find((one) => one.name === name);
    const version = readFileSync(join(folder, "CHANGELOG.md"), "utf8").split(/^## /m).find((part) => part.startsWith("0.2.0\n"));
    assert.deepEqual(steps(version), [], `${name}: nobody has to do anything for 0.2.0`);
    assert.doesNotMatch(version, /Close Pi|close Pi|PI_CODING_AGENT_DIR|Permissions/, name);
  }
});

test("each package's README, its page on npm, says what it needs, how to load it, and where the rest is", { skip: readsSource }, () => {
  const blob = "https://github.com/Zephinel/pi-lot-pack/blob/main/";
  const whole = readFileSync(join(existsSync(join(root, "public", "LICENSE")) ? join(root, "public") : root, "README.md"), "utf8");
  const pi = /needs (Pi \d+\.\d+\.\d+ or later)/.exec(whole)?.[1];
  assert.ok(pi, "the public README says which Pi is needed");
  for (const { name, folder } of buildPackages(root, temporarySync("packages-"))) {
    const readme = readFileSync(join(folder, "README.md"), "utf8");
    const install = /^## Install\n([\s\S]*?)^## /m.exec(readme)[1];
    for (const said of [`pi install npm:${name}`, "`/reload`", pi, `Node.js \`${manifest.engines.node}\``]) assert.ok(install.includes(said), `${name}: Install says ${said}`);
    // The whole pack's own page is the one the others lead to.
    for (const file of ["CHANGELOG.md", "LICENSE", ...(name === manifest.name ? [] : ["README.md"])]) assert.ok(readme.includes(`](${blob}${file})`), `${name}: links to ${file}`);
  }
});

test("Super Footer is the first extension of pi-lot-pack, so its footer replaces Pi's before the others' session start runs", () => {
  // Pi draws its own footer, then runs each extension's session start in load order and waits for each one; a footer
  // can only be set there. Any extension loaded before Super Footer keeps Pi's footer on the screen while it works.
  assert.equal(manifest.pi.extensions[0], "./extensions/super-footer/index.ts");
});

test("published README, changelog and contributing stay aligned with the manifest and CI", { skip: readsSource }, () => {
  const top = existsSync(join(root, "public", "LICENSE")) ? join(root, "public") : root;
  const readme = readFileSync(join(top, "README.md"), "utf8");
  const changelog = readFileSync(join(top, "CHANGELOG.md"), "utf8");
  const contributing = readFileSync(join(top, "CONTRIBUTING.md"), "utf8");
  const nodeVersion = readFileSync(join(root, ".node-version"), "utf8").trim();

  assert.match(readme, new RegExp(`\\bVersion ${manifest.version.replace(/[.+?^${}()|[\]\\]/g, "\\$&")}\\b`), "public README states package.json version");
  assert.ok(readme.includes(`\`${manifest.engines.node}\``), "public README states package.json engines.node");
  assert.ok(readme.includes(`Node ${manifest.engines.node}`), "public README Node badge states package.json engines.node");
  assert.ok(readme.includes(`node-${encodeURIComponent(manifest.engines.node)}-`), "public README Node badge URL matches package.json engines.node");
  assert.match(changelog, new RegExp(`^## ${manifest.version.replace(/[.+?^${}()|[\]\\]/g, "\\$&")}$`, "m"), "CHANGELOG.md has a section for package.json version");

  const workflows = join(top, ".github", "workflows");
  const ciPath = join(workflows, "ci.yml");
  if (existsSync(ciPath)) {
    const ci = readFileSync(ciPath, "utf8");
    const matrix = ci.match(/node:\s*\[([^\]]+)\]/)?.[1];
    assert.ok(matrix, "ci.yml defines a Node matrix");
    const versions = [...matrix.matchAll(/"([^"]+)"/g)].map(([, v]) => v);
    assert.ok(versions.includes(nodeVersion), `ci.yml matrix includes .node-version (${nodeVersion})`);
    for (const v of versions) assert.ok(contributing.includes(v), `CONTRIBUTING.md names CI Node version ${v}`);
  }
  for (const name of ["dialogs.yml", "pi-latest.yml"]) {
    const wfPath = join(workflows, name);
    if (existsSync(wfPath)) assert.ok(readFileSync(wfPath, "utf8").includes(`node: "${nodeVersion}"`), `${name} uses .node-version (${nodeVersion})`);
  }
});

/** GitHub-compatible heading anchor slug (strips inline code/formatting and punctuation, deduplicates repeated headings). */
function headingAnchors(markdown) {
  const anchors = new Set();
  const seen = new Map();
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const base = match[1]
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*~]/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

/** Validates relative links, heading anchors, and portable blockquotes across a virtual map of public files. */
function checkPublicMarkdown(filesByPath) {
  const anchorCache = new Map();
  const anchorsOf = (path) => {
    if (!anchorCache.has(path)) anchorCache.set(path, headingAnchors(readFileSync(filesByPath.get(path), "utf8")));
    return anchorCache.get(path);
  };
  const problems = [];
  for (const [pubPath, diskPath] of [...filesByPath.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!pubPath.endsWith(".md")) continue;
    const lines = readFileSync(diskPath, "utf8").split("\n");
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(`{3,}|~{3,})/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      if (/^\s*>\s*\[!/.test(line)) problems.push(`${pubPath}:${i + 1}: GitHub-only alert syntax does not render on npm`);
      const stripped = line.replace(/(`+)(?!`)(?:(?!\1).)+?\1(?!`)/g, "");
      for (const [, , , target] of stripped.matchAll(/(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        if (/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(target)) continue;
        const hash = target.indexOf("#");
        const rawPath = hash === -1 ? target : target.slice(0, hash);
        const anchor = hash === -1 ? "" : target.slice(hash + 1);
        const resolved = (rawPath ? posix.normalize(posix.join(posix.dirname(pubPath), rawPath)) : pubPath).replace(/\/$/, "");
        const hasTarget = filesByPath.has(resolved) || [...filesByPath.keys()].some((file) => file.startsWith(`${resolved}/`));
        if (!hasTarget) {
          problems.push(`${pubPath}:${i + 1}: target ${target} (${resolved}) is not in the public repository`);
          continue;
        }
        if (anchor && resolved.endsWith(".md") && filesByPath.has(resolved) && !anchorsOf(resolved).has(anchor)) {
          problems.push(`${pubPath}:${i + 1}: anchor #${anchor} not found in ${resolved}`);
        }
      }
    }
  }
  return problems;
}

test("public repository Markdown files have valid relative links, heading anchors, and portable callouts", { skip: readsSource }, () => {
  // Seeded-fault self-test: broken target, broken anchor, and GitHub-only alert must each fail, while code blocks are ignored.
  const fixture = temporarySync("public-md-");
  const goodDoc = join(fixture, "README.md");
  const badDoc = join(fixture, "BAD.md");
  writeFileSync(goodDoc, "# Title\n\n## Section_one\n\nSee [here](#section_one) and [dir](assets).\n```\n> [!NOTE]\n[missing](nope.md)\n```\n");
  writeFileSync(badDoc, "# Bad\n\n> [!WARNING] unportable\n\n[gone](missing.md) [wrong](#no-heading)\n");
  assert.deepEqual(checkPublicMarkdown(new Map([["README.md", goodDoc], ["assets/a.txt", goodDoc]])), []);
  const seeded = checkPublicMarkdown(new Map([["README.md", goodDoc], ["assets/a.txt", goodDoc], ["BAD.md", badDoc]]));
  assert.equal(seeded.length, 3, seeded.join("\n"));
  assert.ok(seeded.some((msg) => msg.includes("GitHub-only alert")));
  assert.ok(seeded.some((msg) => msg.includes("missing.md")));
  assert.ok(seeded.some((msg) => msg.includes("#no-heading")));

  // Build the public file map: published files plus root files from `public/` (or root directly in an exported checkout).
  const filesByPath = new Map(publishedFiles(root).map((file) => [file, join(root, file)]));
  filesByPath.set("package.json", join(root, "package.json"));
  const top = existsSync(join(root, "public", "LICENSE")) ? join(root, "public") : root;
  const walkTop = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".DS_Store" || entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      const rel = relative(top, full).split("\\").join("/");
      if (entry.isDirectory()) {
        if (top === root && !["images", ".github"].includes(rel.split("/")[0])) continue;
        walkTop(full);
      } else {
        filesByPath.set(rel, full);
      }
    }
  };
  walkTop(top);

  assert.ok(filesByPath.has("README.md") && filesByPath.has("CHANGELOG.md") && filesByPath.has("docs/configuration.md"));
  assert.deepEqual(checkPublicMarkdown(filesByPath), []);
});
