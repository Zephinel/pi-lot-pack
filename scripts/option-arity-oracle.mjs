// A check to run by hand on a Mac, not a test (it runs this machine's tools): for each short option that
// `src/permissions/evaluate/commands.ts` gives a value (`data`), does the host's own tool read the next word as a file
// while the evaluator does not report it? Each line it prints is a wrong allow: read that command both ways (`MACOS` in
// commands.ts, as ls and cp are). Its first run found `ls -T`, `-w` and `-I`. It checks short options
// only, and runs no cp or mv; run on Linux, it checks GNU's tools the same way.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { evaluateCorpusCase } from "../test/permissions/support/corpus-fixture.mjs";
const src = readFileSync(new URL("../src/permissions/evaluate/commands.ts", import.meta.url), "utf8");
const grab = (name) => { const m = src.match(new RegExp(`\\b${name}: \\{([^}]*)\\}`)); return m ? m[1] : ""; };
const data = (body) => (body.match(/data: "([^"]*)"/)?.[1] ?? "").split(" ").filter(Boolean);
const GREP = src.match(/const GREP = \{([^}]*)\}/)[1];
const cmds = { grep: data(GREP), sort: data(grab("sort")), uniq: data(grab("uniq")), head: data(grab("head")), tail: data(grab("tail")), cut: data(grab("cut")), du: data(grab("du")), ls: data(grab("ls")), stat: data(grab("stat")), diff: data(grab("diff")), column: data(grab("column")), nl: data(grab("nl")), cp: data(grab("cp")), mv: data(grab("mv")) };
const SENT = "/nonexistent-sentinel-zz/f";
for (const [cmd, opts] of Object.entries(cmds)) for (const o of opts) {
  if (!/^-[A-Za-z]$/.test(o)) continue; // short options only: long ones mostly fail on BSD
  if (cmd === "cp" || cmd === "mv") continue; // do not run writers
  const args = cmd === "grep" ? [o, SENT, "pat", "/dev/null"] : cmd === "diff" ? [o, SENT, "/dev/null", "/dev/null"] : [o, SENT];
  const r = spawnSync(cmd === "ls" ? "/bin/ls" : cmd, args, { encoding: "utf8", timeout: 3000, input: "" });
  const out = (r.stderr || "") + (r.stdout || "");
  const macFile = out.includes(SENT) && /No such file|cannot open|not found/i.test(out) && !/illegal|invalid|unknown|usage/i.test(out.split("\n")[0]);
  const d = evaluateCorpusCase({ tool: "bash", dir: "read-and-change", input: { command: `${cmd} ${args.join(" ").replace(SENT, "/work/Outside/a.txt")}` } }, "strict");
  const seen = d.facts.paths.some((p) => p.resolved === "/work/Outside/a.txt");
  if (macFile && !seen) console.log("wrong allow:", cmd, o, "| evaluator:", d.kind, "| tool:", out.split("\n")[0]);
}
console.log("checked");
