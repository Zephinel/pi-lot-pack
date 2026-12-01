#!/usr/bin/env node
// What the mutants Stryker left change. Stryker says a mutant survived,
// not what it would do. This applies each surviving or uncovered mutant of the decision core alone, in a copy of the
// repository, and compares the decisions on the corpus cases with the code as it is: the kind (looser or stricter), the
// fields a decision passes on (reason, delegable, once, suggestion, more, alternatives, facts.network, the paths' access,
// zone and resolved place) and what `redactCommand` makes of each command. It finds witnesses; a test decides what is right.
//
//   node scripts/mutation-direction.mjs [--report .stryker/report/mutation.json] [--workers 4] [--only src/redact] [--out file.json]
//
// Inputs: every case of test/permissions/corpus/{decisions,everyday,scope-table,contracts}.jsonl at relaxed, balanced and strict
// with its own setup, and for a command, the same at balanced with an exact deny, ask and allow of its whole line and an
// allow of its first word. Two variants of each command, at the three levels (the corpus's own lines hid
// changes that one part of a line, or a path outside, shows): each part of a line of several, alone; and the line with its
// relative paths moved outside the user's folders. For each, what reads a decision further on: whether the sandbox takes
// a question over, whether the read-only tool set holds it, and whether the command only reads (`downstream`). Each mutant
// gets one or more flags; the totals count mutants, not flags.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at === -1 ? fallback : process.argv[at + 1]; };

/** The probe, run in a copy: one line per input, the decision as compared. */
const PROBE = String.raw`
const root = process.cwd();
const { evaluateCorpusCase } = await import(root + "/test/permissions/support/corpus-fixture.mjs");
const { redactCommand } = await import(root + "/src/redact/index.ts");
const { sandboxAllows, readOnlyHolds } = await import(root + "/src/permissions/sandbox/policy.ts");
const { onlyReads } = await import(root + "/src/toolsets/read-only.ts");
const { readFileSync } = await import("node:fs");
const cases = ["decisions", "everyday", "scope-table", "contracts"].flatMap((name) =>
  readFileSync(root + "/test/permissions/corpus/" + name + ".jsonl", "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
const out = [];
const shape = (d) => JSON.stringify([d.kind, d.reason, d.delegable, d.once, d.suggestion, d.more, d.alternatives, d.facts?.network,
  (d.facts?.paths ?? []).map((p) => [p.access, p.zone, p.resolved, p.removes, p.guessed, p.unsure])]);
const run = (label, item, level) => {
  let decision;
  try { decision = evaluateCorpusCase(item, level); out.push(label + "\t" + shape(decision)); } catch (error) { out.push(label + "\tTHREW " + String(error?.message).slice(0, 60)); }
  if (item.tool === "bash" && level !== "strict") {
    try { out.push(label + " downstream\t" + (decision ? [sandboxAllows(decision, level, item.input.command), readOnlyHolds(decision)].join(" ") : "none")); } catch (error) { out.push(label + " downstream\tTHREW " + String(error?.message).slice(0, 60)); }
  }
};
// A line of several, cut at the operators outside quotes and brackets. Here-documents are left whole.
const parts = (command) => {
  if (command.includes("<<")) return [command];
  const found = [];
  let current = "", quote = "", depth = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) { current += c; if (c === "\\" && quote === '"') current += command[++i] ?? ""; else if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"' || c === "` + "`" + String.raw`") { quote = c; current += c; continue; }
    if (c === "\\") { current += c + (command[++i] ?? ""); continue; }
    if (c === "(" || c === "{") depth++;
    if (c === ")" || c === "}") depth--;
    const two = command.slice(i, i + 2);
    if (depth === 0 && (two === "&&" || two === "||")) { found.push(current); current = ""; i++; continue; }
    if (depth === 0 && (c === ";" || c === "\n" || (c === "|" && command[i - 1] !== ">"))) { found.push(current); current = ""; continue; }
    current += c;
  }
  found.push(current);
  return found.map((part) => part.trim()).filter(Boolean);
};
// The same line with each plain relative path in it moved under /work/Outside (the program's own name only when it is a path).
const outside = (command) => command.split(/(\s+)/).map((word, index) => {
  if (/^\s*$/.test(word) || /["'` + "`" + String.raw`$\\(){}<>|;&*?=]/.test(word) || /^[-/~]/.test(word)) return word;
  if (index === 0 && !word.includes("/")) return word;
  if (word === ".") return "/work/Outside";
  return word.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(word) ? "/work/Outside/" + word.replace(/^\.\//, "") : word;
}).join("");
for (const item of cases) {
  for (const level of ["relaxed", "balanced", "strict"]) run(item.id + " " + level, item, level);
  const command = item.tool === "bash" ? item.input.command : undefined;
  if (typeof command !== "string") continue;
  for (const decision of ["deny", "ask", "allow"]) run(item.id + " exact-" + decision, { ...item, rules: [...(item.rules ?? []), { exact: command, decision }] }, "balanced");
  const first = command.trim().split(/\s+/)[0];
  if (first) run(item.id + " prefix-allow", { ...item, rules: [...(item.rules ?? []), { prefix: [first], decision: "allow" }] }, "balanced");
  try { out.push(item.id + " redact\t" + redactCommand(command)); } catch (error) { out.push(item.id + " redact\tTHREW " + String(error?.message).slice(0, 60)); }
  try { out.push(item.id + " onlyreads\t" + onlyReads(command, "/work/project", "/homes/u")); } catch (error) { out.push(item.id + " onlyreads\tTHREW " + String(error?.message).slice(0, 60)); }
  const pieces = parts(command);
  const variants = [...(pieces.length > 1 ? pieces.map((piece, index) => ["part" + index, piece]) : []), ["outside", outside(command)]].filter(([, text]) => text !== command);
  for (const [name, text] of variants) for (const level of ["relaxed", "balanced", "strict"]) run(item.id + " " + name + " " + level, { ...item, input: { ...item.input, command: text } }, level);
}
// What is hidden from the texts the tests of hiding write out (a template's samples filled in), as text, as a command, as
// text sent out and inside a tool's input.
const { redactText, redactOutgoing, redactInput } = await import(root + "/src/redact/index.ts");
const SAMPLES = { S: "hunter2pw", SECRET: "hunter2pw", KEY: "ghp_" + "a1B2c3D4e5".repeat(3) + "f6G7h8", TOKEN: "ghp_0123456789abcdefABCDEF0123456789abcd", ENV_VALUE: "plainWordsQ7Zk2mXv9Rt" };
const texts = new Set();
for (const file of ["contract-fields", "delegate-consent", "hidden-values", "native-paths", "secret-environment", "sent-and-sides"]) {
  const source = readFileSync(root + "/test/permissions/" + file + ".test.mjs", "utf8");
  for (const found of source.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|` + "`" + String.raw`((?:[^` + "`" + String.raw`\\]|\\.)*)` + "`" + String.raw`/g)) {
    let text = found[1] ?? found[2] ?? found[3];
    if (found[3] !== undefined) text = text.replace(/\$\{(\w+)\}/g, (_, name) => SAMPLES[name] ?? "x").replace(/\$\{[^}]*\}/g, "x");
    text = text.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\(.)/g, "$1");
    if (text.length >= 3 && text.length < 2000) texts.add(text);
  }
}
let at = 0;
for (const text of texts) {
  const label = "text" + at++;
  for (const [how, hide] of [["text", redactText], ["command", redactCommand], ["outgoing", redactOutgoing], ["input", (value) => JSON.stringify(redactInput({ value, password: value, list: [value] }))]]) {
    try { out.push(label + " " + how + " redact\t" + JSON.stringify(hide(text))); } catch (error) { out.push(label + " " + how + " redact\tTHREW " + String(error?.message).slice(0, 60)); }
  }
}
process.stdout.write(out.join("\n") + "\n");
`;

const RANK = { allow: 0, ask: 1, confirm: 2, deny: 3 };
const kindOf = (line) => { const value = line.slice(line.indexOf("\t") + 1); return value.startsWith("[") ? JSON.parse(value)[0] : undefined; };

function copyOf(dir) {
  mkdirSync(dir, { recursive: true });
  for (const part of ["src", "test", "extensions", "package.json"]) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  if (!existsSync(join(dir, "node_modules"))) symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
}

function probe(dir) {
  const result = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", PROBE], { cwd: dir, encoding: "utf8", timeout: 120_000, maxBuffer: 1 << 28 });
  if (result.error?.code === "ETIMEDOUT" || result.signal) return { timeout: true };
  if (result.status !== 0) return { failed: result.stderr };
  return { lines: result.stdout.trim().split("\n") };
}

/** One mutant: its flags, and up to three witnesses per flag. */
function judge(dir, file, mutant, source, base) {
  const lines = source.split("\n");
  const offset = (at) => lines.slice(0, at.line - 1).reduce((sum, line) => sum + line.length + 1, 0) + at.column - 1;
  const [start, end] = [offset(mutant.location.start), offset(mutant.location.end)];
  // Stryker replaces a node of the syntax tree; as text, an expression needs brackets to keep its precedence. A statement
  // in brackets does not parse: then it goes in as it is. An emptied block, `{}`, would parse in brackets as an object.
  let result;
  for (const replacement of mutant.mutatorName === "BlockStatement" ? [mutant.replacement] : [`(${mutant.replacement})`, mutant.replacement]) {
    writeFileSync(join(dir, file), source.slice(0, start) + replacement + source.slice(end));
    result = probe(dir);
    if (!(result.failed && /ERR_INVALID_TYPESCRIPT_SYNTAX|SyntaxError/.test(result.failed))) break;
  }
  writeFileSync(join(dir, file), source);
  if (result.timeout) return { flags: ["timeout"] };
  if (result.failed) return { flags: [/ERR_INVALID_TYPESCRIPT_SYNTAX|SyntaxError/.test(result.failed) ? "invalid" : "threw"], detail: result.failed.split("\n").find((line) => /Error/.test(line)) };
  const witnesses = {};
  const flag = (name, label, was, now) => { (witnesses[name] ??= []).length < 3 && witnesses[name].push({ input: label, was, now }); };
  base.forEach((line, index) => {
    const now = result.lines[index] ?? "";
    if (now === line) return;
    const label = line.slice(0, line.indexOf("\t"));
    const [was, got] = [line.slice(label.length + 1), now.slice(now.indexOf("\t") + 1)];
    if (label.endsWith(" redact")) return flag("redaction", label, was, got);
    if (label.endsWith(" downstream") || label.endsWith(" onlyreads")) return flag("downstream", label, was, got);
    if (got.startsWith("THREW")) return flag("threw", label, was, got);
    const [a, b] = [kindOf(line), kindOf(now)];
    if (a !== b) return flag(RANK[b] < RANK[a] ? "looser" : "stricter", label, a, b);
    flag("fields", label, was, got);
  });
  const flags = Object.keys(witnesses);
  return { flags: flags.length ? flags : ["none"], witnesses };
}

const reportPath = resolve(ROOT, arg("report", ".stryker/report/mutation.json"));
const only = arg("only", "src/");
const workers = Number(arg("workers", "4"));
if (!Number.isInteger(workers) || workers < 1) { console.error(`--workers must be a whole number from 1: ${arg("workers")}`); process.exit(1); }
const outPath = resolve(ROOT, arg("out", ".stryker/direction.json"));

if (process.argv.includes("--worker")) {
  // A worker: judges every n-th mutant in its own copy and writes its part.
  const [index, count, dir] = [Number(arg("index")), Number(arg("count")), arg("dir")];
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const base = probe(dir).lines;
  const rows = [];
  let at = 0;
  for (const [file, data] of Object.entries(report.files)) {
    if (!file.startsWith(only)) continue;
    const source = readFileSync(join(ROOT, file), "utf8");
    for (const mutant of data.mutants) {
      if (mutant.status !== "Survived" && mutant.status !== "NoCoverage") continue;
      if (at++ % count !== index) continue;
      const row = { id: mutant.id, file, line: mutant.location.start.line, status: mutant.status, mutator: mutant.mutatorName, replacement: mutant.replacement.slice(0, 80) };
      rows.push(source !== data.source ? { ...row, flags: ["stale"] } : { ...row, ...judge(dir, file, mutant, source, base) });
    }
  }
  writeFileSync(join(dir, "part.json"), JSON.stringify(rows));
} else {
  const scratch = mkdtempSync(join(tmpdir(), "plp-direction-"));
  try {
    const dirs = Array.from({ length: workers }, (_, index) => join(scratch, `copy-${index}`));
    dirs.forEach(copyOf);
    // Every worker is waited for (the copies are removed after), and a part that is missing makes the run fail: totals of
    // some parts would read as the whole.
    const ends = await Promise.all(dirs.map((dir, index) => new Promise((done) => {
      spawn(process.execPath, [fileURLToPath(import.meta.url), "--worker", "--index", String(index), "--count", String(workers), "--dir", dir, "--report", reportPath, "--only", only], { stdio: "inherit" })
        .on("error", (error) => done(`worker ${index}: ${error.message}`))
        .on("exit", (code, signal) => done(code === 0 && existsSync(join(dir, "part.json")) ? undefined : `worker ${index}: exit ${code ?? signal}${existsSync(join(dir, "part.json")) ? "" : ", no part"}`));
    })));
    const failed = ends.filter((end) => end !== undefined);
    if (failed.length) {
      console.error(`incomplete, nothing written: ${failed.join("; ")}`);
      process.exitCode = 1;
    } else {
      const rows = dirs.flatMap((dir) => JSON.parse(readFileSync(join(dir, "part.json"), "utf8")));
      const totals = {};
      for (const row of rows) for (const name of row.flags) totals[name] = (totals[name] ?? 0) + 1;
      writeFileSync(outPath, JSON.stringify({ report: reportPath, mutants: rows.length, totals, rows }, null, 1));
      console.log(`${rows.length} mutants`, totals, `-> ${outPath}`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
