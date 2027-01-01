#!/usr/bin/env node
// The npm packages of Pi-lot Pack, built from the public tree into a folder of their own, one folder each:
// `pi-lot-pack` with every extension, and one package for each extension alone. All of them have the version of
// `package.json` and are published together; each is cut from the same folders, so no import is rewritten.
//
//   node scripts/packages.mjs <out> [--release <version>]
//
// No version is published by accident: the packages are `private`, which npm refuses to publish, unless the release
// workflow builds them, for the version it was run with. There npm may only stage them, and the maintainer approves
// each version at npm. A prerelease (`0.2.0-alpha.0`) goes out under the tag `next`, so nobody gets it without asking
// for it.
//
// What a package holds follows the `files` list of `package.json`: its folders, without the tests and pictures there.
// The README is the package's own (the public one, or the extension's). Its relative links and those of the changelog are
// made absolute, as the npm page cannot follow a link inside the repository. In every other document of a package, so are
// the links to what the package does not hold.
//
// Pi shows a package's changelog after an update, so an extension alone has only what is for it: see `changelogFor`.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY = "Zephinel/pi-lot-pack";
const BRANCH = "main";
const RAW = `https://raw.githubusercontent.com/${REPOSITORY}/${BRANCH}/`;
const BLOB = `https://github.com/${REPOSITORY}/blob/${BRANCH}/`;
/** The release workflow on the main branch, as GitHub Actions names a run of it. */
const RELEASE_WORKFLOW = `${REPOSITORY}/.github/workflows/release.yml@refs/heads/${BRANCH}`;
const PEERS = ["@earendil-works/pi-coding-agent", "@earendil-works/pi-tui"];

/**
 * Each package alone: its folders (with what they import: `extensions/shared/` for every one, the folders of `src/`
 * for the permission extension and the tool sets), its entries, its README and its gallery picture. `pi-lot-pack` is
 * every extension.
 */
export const SINGLES = [
  {
    name: "pi-lot-pack-permissions",
    description: "Pi asks before a tool call that no rule covers, remembers the answer, blocks secret files, and can sandbox commands on macOS.",
    folders: ["extensions/permissions", "extensions/shared", "src/permissions", "src/investigation", "src/redact"],
    extensions: ["./extensions/permissions/index.ts"],
    readme: "extensions/permissions/README.md",
    image: "extensions/permissions/images/question.png",
  },
  {
    name: "pi-lot-pack-toolsets",
    description: "Chooses which tools and commands Pi can use, with presets, tool sets of your own and shortcuts.",
    // A command that only reads is known by the permission extension's tables, which import nothing of it.
    folders: ["extensions/toolsets", "extensions/shared", "src/toolsets", "src/permissions/evaluate"],
    extensions: ["./extensions/toolsets/index.ts"],
    readme: "extensions/toolsets/README.md",
    image: "extensions/toolsets/images/main-page.png",
  },
  {
    name: "pi-lot-pack-super-footer",
    description: "Replaces Pi's footer with configurable rows, many ways for modules to meet, seventeen palettes, moving effects and a live browser settings page.",
    folders: ["extensions/super-footer", "extensions/shared"],
    extensions: ["./extensions/super-footer/index.ts"],
    skills: ["./extensions/super-footer/skills"],
    readme: "extensions/super-footer/README.md",
    image: "extensions/super-footer/images/gallery.png",
  },
  {
    name: "pi-lot-pack-notifier",
    description: "A desktop notification, a sound, the terminal bell or a command of yours when Pi finishes, fails or asks, and for the events of any extension.",
    folders: ["extensions/notifier", "extensions/shared"],
    extensions: ["./extensions/notifier/index.ts"],
    skills: ["./extensions/notifier/skills"],
    readme: "extensions/notifier/README.md",
    image: "extensions/notifier/images/settings.png",
  },
  {
    name: "pi-lot-pack-copy-shortcut",
    description: "Copies the last assistant message to the clipboard with a shortcut of your choice.",
    folders: ["extensions/copy-shortcut", "extensions/shared"],
    extensions: ["./extensions/copy-shortcut/index.ts"],
    readme: "extensions/copy-shortcut/README.md",
  },
  {
    name: "pi-lot-pack-sync",
    description: "Keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder, and continues Pi's sessions on another computer.",
    folders: ["extensions/sync", "extensions/shared"],
    extensions: ["./extensions/sync/index.ts"],
    readme: "extensions/sync/README.md",
    image: "extensions/sync/images/main-page.png",
  },
];

/** The `files` list of `package.json` as what it keeps and what it leaves out: folders, and `*` for one folder name. */
function filesRule(manifest) {
  const pattern = (entry) => new RegExp(`^${entry.replace(/\/$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}(?:/|$)`);
  const kept = manifest.files.filter((entry) => !entry.startsWith("!")).map(pattern);
  const left = manifest.files.filter((entry) => entry.startsWith("!")).map((entry) => pattern(entry.slice(1)));
  return (path) => kept.some((one) => one.test(path)) && !left.some((one) => one.test(path));
}

/** Every file under `folder`, as paths from `root` with `/`; not the folder notes macOS's Finder leaves. */
function walk(root, folder) {
  const found = [];
  const visit = (path) => {
    for (const name of readdirSync(join(root, path))) {
      if (name === ".DS_Store") continue;
      const inner = posix.join(path, name);
      if (statSync(join(root, inner)).isDirectory()) visit(inner);
      else found.push(inner);
    }
  };
  if (existsSync(join(root, folder))) visit(folder);
  return found;
}

/** A Markdown link or picture: its text can hold brackets of its own, as a badge does, a picture that is a link. */
const LINK = /(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(([^)\s]+)\)/g;
/** The address of a link or a picture in HTML. */
const HTML_LINK = /(<(?:img|a)\b[^>]*\b(src|href)=")([^"]+)(")/g;
const isRelative = (link) => !/^(?:[a-z][a-z+.-]*:|#|\/\/)/i.test(link);
/** The path from the root that a relative link of the document at `at` leads to, and its anchor. */
function targetOf(link, at) {
  const [path, anchor = ""] = link.split(/(?=#)/);
  return { path: posix.normalize(posix.join(posix.dirname(at), path)), anchor };
}

/**
 * Relative links and pictures of a document at `at` (a path from the root) as links into the repository on GitHub.
 * `stays`: whether a path from the root is where the document will be read, so that a link to it is left as it is.
 */
export function absoluteLinks(text, at, stays = () => false) {
  const target = (link, picture) => {
    if (!isRelative(link)) return link;
    const { path, anchor } = targetOf(link, at);
    return stays(path) ? link : `${picture ? RAW : BLOB}${path}${anchor}`;
  };
  const links = (part) => part.replace(LINK, (_, bang, label, link) => `${bang}[${links(label)}](${target(link, Boolean(bang))})`);
  return links(text).replace(HTML_LINK, (_, before, kind, link, after) => `${before}${target(link, kind === "src")}${after}`);
}

/** The relative links of a document, also of a kind that `absoluteLinks` does not rewrite: with a title, in angle brackets, or defined apart from their text. Not those in code. */
export function relativeLinks(text) {
  const prose = text.replace(/^\s*(`{3,})[\s\S]*?^\s*\1/gm, "").replace(/(`+)(?!`).+?\1(?!`)/g, "");
  return [/\]\(\s*<?([^)\s>]+)/g, /^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm, /<[a-z][^>]*\b(?:src|href|srcset)\s*=\s*["']?([^"'\s>]+)/gi]
    .flatMap((pattern) => [...prose.matchAll(pattern)].map((match) => match[1])).filter(isRelative);
}

/** Whether a version is a prerelease: `0.2.0-alpha.0`, not `0.2.0` or `0.2.0+a-b`. */
export const isPrerelease = (version) => /^\d+\.\d+\.\d+-/.test(version);

/**
 * The changelog for one extension, named by the title of its README. A `####` heading names the extensions that what is
 * under it is for (`#### Permissions, Toolsets`), and what is under no such heading is for everyone. A heading that is
 * left with nothing under it goes too, also that of a version.
 */
export function changelogFor(text, title, titles) {
  const sections = [{ level: 0, lines: [] }];
  let kept = true;
  for (const line of text.split("\n")) {
    const [, marks, heading] = /^(#{1,6}) (.+)$/.exec(line) ?? [];
    if (marks?.length === 4) {
      const names = heading.split(", ");
      const unknown = names.find((name) => !titles.includes(name));
      if (unknown) throw new Error(`CHANGELOG.md: "${line}" names no extension in "${unknown}". Use ${titles.join(", ")}.`);
      kept = names.includes(title);
    } else if (marks?.length < 4) kept = true;
    if (!kept) continue;
    if (marks) sections.push({ level: marks.length, lines: [line] });
    else sections.at(-1).lines.push(line);
  }
  const left = [];
  for (const section of sections.reverse()) {
    const empty = section.level > 1 && section.lines.slice(1).every((line) => !line.trim());
    if (!empty || left[0]?.level > section.level) left.unshift(section);
  }
  return `${left.flatMap((section) => section.lines).join("\n").trimEnd()}\n`;
}

/** Builds every package into `out/<name>/`; npm publishes them only with `confirmed`. `root` is the public tree; in the development repository, its `public/` holds the README, licence and changelog. */
export function buildPackages(root, out, { confirmed = false } = {}) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const top = existsSync(join(root, "public", "LICENSE")) ? join(root, "public") : root;
  const kept = filesRule(manifest);
  const everything = [...new Set(manifest.files.filter((entry) => !entry.startsWith("!") && !entry.includes("*")).map((entry) => entry.replace(/\/$/, "")))];
  const shared = {
    version: manifest.version,
    ...(confirmed ? {} : { private: true }),
    ...(isPrerelease(manifest.version) ? { publishConfig: { tag: "next" } } : {}),
    keywords: manifest.keywords,
    license: "Apache-2.0",
    author: "Zephinel",
    repository: { type: "git", url: `git+https://github.com/${REPOSITORY}.git` },
    homepage: `https://github.com/${REPOSITORY}#readme`,
    bugs: { url: `https://github.com/${REPOSITORY}/issues` },
    engines: manifest.engines,
    type: manifest.type,
    peerDependencies: manifest.peerDependencies,
    peerDependenciesMeta: manifest.peerDependenciesMeta,
  };
  const all = {
    name: manifest.name,
    description: manifest.description,
    folders: everything.filter((entry) => existsSync(join(root, entry)) && statSync(join(root, entry)).isDirectory()),
    extensions: manifest.pi.extensions,
    skills: manifest.pi.skills,
    readme: "README.md",
    image: manifest.pi.image?.replace(RAW, ""),
    dependencies: manifest.dependencies,
  };
  const titleOf = (single) => /^# (.+)$/m.exec(readFileSync(join(root, single.readme), "utf8"))[1];
  const titles = SINGLES.map(titleOf);
  rmSync(out, { recursive: true, force: true });
  const built = [];
  for (const one of [all, ...SINGLES]) {
    const folder = join(out, one.name);
    // The notifier's adapter for an extension of this pack goes only with that extension: without it, the adapter would
    // say an extension sends what none does.
    const carries = (file) => { const source = /^extensions\/notifier\/adapters\/([^/]+)\.json$/.exec(file)?.[1]; return !source || one.extensions.includes(`./extensions/${source}/index.ts`); };
    const files = [...new Set(one.folders.flatMap((entry) => walk(root, entry)))].filter(kept).filter(carries);
    const holds = (path) => files.some((file) => file === path || file.startsWith(`${path.replace(/\/$/, "")}/`));
    for (const file of files) {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      if (file.endsWith(".md")) writeFileSync(join(folder, file), absoluteLinks(readFileSync(join(root, file), "utf8"), file, holds));
      else cpSync(join(root, file), join(folder, file));
    }
    // In the development repository the licence and changelog are in `public/`, the notices at the root, as in the public one.
    const legal = ["LICENSE", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md"].filter((file) => existsSync(join(top, file)) || existsSync(join(root, file)));
    for (const file of legal) {
      const from = existsSync(join(top, file)) ? join(top, file) : join(root, file);
      const text = () => readFileSync(from, "utf8");
      if (file === "CHANGELOG.md" && one !== all) writeFileSync(join(folder, file), absoluteLinks(changelogFor(text(), titleOf(one), titles), file));
      else if (file.endsWith(".md")) writeFileSync(join(folder, file), absoluteLinks(text(), file));
      else cpSync(from, join(folder, file));
    }
    const at = one === all ? "README.md" : one.readme;
    writeFileSync(join(folder, "README.md"), absoluteLinks(readFileSync(join(one === all ? top : root, one.readme), "utf8"), at));
    const imports = importsOf(folder, files);
    const dependencies = Object.fromEntries(Object.entries(manifest.dependencies).filter(([name]) => imports.has(name)));
    writeFileSync(join(folder, "package.json"), `${JSON.stringify({
      name: one.name,
      ...shared,
      description: one.description,
      ...(Object.keys(dependencies).length ? { dependencies } : {}),
      pi: {
        extensions: one.extensions,
        ...(one.skills ? { skills: one.skills } : {}),
        ...(one.image ? { image: `${RAW}${one.image}` } : {}),
      },
    }, null, 2)}\n`);
    built.push({ name: one.name, folder, files: [...files, ...legal, "README.md", "package.json"] });
  }
  return built;
}

/**
 * Import statements only, not the word in a string: `import`/`export … from "…"` from the start of a line (over
 * several lines, which hold no quote or semicolon before `from`), `import "…"`, and `import("…")`.
 */
const IMPORTS = [/^(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']/gm, /^import\s*["']([^"']+)["']/gm, /\bimport\(\s*["']([^"']+)["']\s*\)/g];
const specifiersOf = (text) => IMPORTS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]));

/** The package names the code of a package imports (`node:` and Pi's own left out). */
export function importsOf(folder, files) {
  const names = new Set();
  for (const file of files.filter((one) => /\.(?:[cm]?[jt]s)$/.test(one))) {
    for (const specifier of specifiersOf(readFileSync(join(folder, file), "utf8"))) {
      if (specifier.startsWith(".") || specifier.startsWith("node:")) continue;
      names.add(specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]);
    }
  }
  return names;
}

/** What is wrong with a built package: a relative import that leaves it or finds nothing, an undeclared package, an entry that is not there, a link of a document that leads nowhere from it. */
export function problemsOf({ folder, files }) {
  const problems = [];
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);
  for (const file of files.filter((one) => /\.(?:[cm]?[jt]s)$/.test(one))) {
    const text = readFileSync(join(folder, file), "utf8");
    for (const specifier of specifiersOf(text)) {
      if (specifier.startsWith("node:")) continue;
      if (!specifier.startsWith(".")) {
        const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
        if (!declared.has(name)) problems.push(`${manifest.name}: ${file} imports ${name}, which the package does not declare`);
        continue;
      }
      const target = resolve(join(folder, dirname(file)), specifier);
      if (relative(folder, target).startsWith("..")) problems.push(`${manifest.name}: ${file} imports ${specifier}, outside the package`);
      else if (!existsSync(target)) problems.push(`${manifest.name}: ${file} imports ${specifier}, which is not in the package`);
    }
  }
  for (const entry of [...manifest.pi.extensions, ...(manifest.pi.skills ?? [])]) if (!existsSync(join(folder, entry))) problems.push(`${manifest.name}: ${entry} is not in the package`);
  for (const file of files.filter((one) => one.endsWith(".md"))) {
    for (const link of relativeLinks(readFileSync(join(folder, file), "utf8"))) {
      const { path } = targetOf(link, file);
      if (file === "README.md") problems.push(`${manifest.name}: ${file} links to ${link}, which the npm page cannot follow`);
      else if (path.startsWith("..") || !existsSync(join(folder, path))) problems.push(`${manifest.name}: ${file} links to ${link}, which is not in the package`);
    }
  }
  for (const file of files) if (/(?:^|\/)(?:test|images)\//.test(file)) problems.push(`${manifest.name}: ${file} is a test or a picture`);
  return problems;
}

// As a URL, so that a path with a space or a letter outside ASCII is the same on both sides.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--release");
  const release = at >= 0;
  const [, asked] = release ? args.splice(at, 2) : [];
  const [out, ...more] = args;
  if (!out || more.length || out.startsWith("-") || (release && !asked)) { console.error("Usage: node scripts/packages.mjs <out> [--release <version>]"); process.exit(1); }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const confirmed = release && process.env.GITHUB_WORKFLOW_REF === RELEASE_WORKFLOW && asked === version;
  if (release && process.env.GITHUB_WORKFLOW_REF !== RELEASE_WORKFLOW) console.error("--release works only in the release workflow: CONTRIBUTING.md, Releases.");
  else if (release && !confirmed) console.error(`The version asked for is ${asked}; package.json has ${version}.`);
  const built = buildPackages(root, resolve(out), { confirmed });
  const problems = built.flatMap(problemsOf);
  for (const one of built) console.log(`${one.name}  ${one.files.length} files  ${one.folder}`);
  for (const problem of problems) console.error(problem);
  if (!confirmed) console.log(`${version} is not confirmed: npm will refuse to publish these packages.`);
  if (problems.length || (release && !confirmed)) process.exit(1);
}
