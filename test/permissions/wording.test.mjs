// Systematic wording invariants and text fence for the permission extension and tool sets. Covers three layers:
// 1. Dynamic exhaustiveness over every Reason, FLAGGED concern and chat-visible refusal (no manual arrays to go stale).
// 2. Edge-value rendering and behavioral truth (0/1/many, external errors ending in '.', prompt warnings matching the
//    buttons actually shown).
// 3. A text fence over every user-facing copy file so a new string added later cannot reintroduce banned forms.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { publishedFiles } from "../../scripts/public-files.mjs";
import { DIAGRAMS } from "../../scripts/readme-diagrams.mjs";

import { ANSWERED, WHY, labelFor, text, title, why } from "../../extensions/permissions/copy.ts";
import { FOUND, LOOK_ENDED, NO_ANSWER, delegateText } from "../../extensions/permissions/delegate-copy.ts";
import { BECAUSE, FLAGGED, blocked, refusedByDelegate, toModel } from "../../extensions/permissions/model-copy.ts";
import { question } from "../../extensions/permissions/question.ts";
import { judgeCall } from "../../src/permissions/verdict.ts";
import { LEVEL_CHOICES, ruleFor, rulesText } from "../../extensions/permissions/rules-copy.ts";
import { sandboxText } from "../../extensions/permissions/sandbox-copy.ts";
import { words as copyShortcutWords } from "../../extensions/copy-shortcut/copy.ts";
import { words as notifierWords } from "../../extensions/notifier/copy.ts";
import { renderTemplate } from "../../extensions/notifier/template-config.ts";
import { words as sharedWords } from "../../extensions/shared/copy.ts";
import { words as footerWords } from "../../extensions/super-footer/copy.ts";
import { words as syncWords } from "../../extensions/sync/copy.ts";
import { TEMPLATES } from "../../extensions/sync/templates.ts";
import { words as toolsetWords } from "../../extensions/toolsets/copy.ts";
import { ours } from "../../src/permissions/system-error.ts";
import { readsSource } from "../support/mutation.mjs";

/**
 * Pi is the assistant or the app. What the extension does itself (saving, reading its own files, comparing) has no actor
 * that the reader knows. Pi saves its own sessions, and keeps some keys for itself.
 */
const PI_AS_EXTENSION = {
  name: "Pi acting as the extension",
  pattern: new RegExp([
    String.raw`\bPi (?:(?:then|also|now|still) )?(?:${[
      "allowed|blocked|decided|saved|replaces|removed|closed|compares|checks|tracks|tries again",
      "saves(?! (?:its|this project's) sessions)|keeps(?! for itself)",
      "could not (?:save|read|write|copy|import|close)|does not (?:save|compare|track)",
      "cannot (?:save|write|delete|compare|read (?:whether|this\\b))|can neither (?:save|read|write|remove|delete)|can read this again",
    ].join("|")})\b`,
    String.raw`\bHow should Pi notify\b`,
  ].join("|")),
};

const BANNED = [
  { name: "may (use can or possibly)", pattern: /\bmay\b/i },
  { name: "future/conditional tense (would/will)", pattern: /\b(would|will)\b/i },
  { name: "names the permission extension", pattern: /\bthe permission extension\b/i },
  { name: "coined phrase: files of passwords", pattern: /\bfiles of passwords\b/i },
  { name: "coined phrase: closed to / kept closed / passwords and keys open", pattern: /\b(closed to|kept closed|passwords and keys open|nothing closed|were closed)\b/i },
  { name: "coined phrase: needs your OK", pattern: /\bneeds your ok\b/i },
  { name: "garden-path participle: read before apply", pattern: /\bread before apply\b/i },
  { name: "non-native: settings from before / to any place / can be written / needs more than", pattern: /\b(settings from before|to any place|can be written|needs more than \d)\b/i },
  { name: "non-native: can show here / from high up / cost an hour / tokens a second / countable 'a text'", pattern: /\b(can show here|from high up|cost an hour|tokens a second)\b|\ba text\b(?!\s+(?:box|field|file|color|editor|input|line|message|node|value|span|block|string|label|hint|notice|prompt|row|run|entry|view|search)s?\b)/i },
  { name: "phrasal verb (written over / go back / come back / go to Tools / sends data out / let in / keep out / go through / came in / set up / put back)", pattern: /\b(written over|go back|come back|go to Tools|sends data out|let in|keep out|go through|came in|set up|put (?:it|them) back)\b/i },
  { name: "uses 'agent message' instead of Pi", pattern: /\bagent messages?\b/i },
  { name: "lone sentence-initial Then", pattern: /(?:^|[.!?]\s+)Then\b/ },
  { name: "non-native 'email names' (use 'email user names')", pattern: /\bemail names?\b/i },
  { name: "non-native: from nothing / each time keeps / lines of settings / shortened form", pattern: /\b(from nothing|each time keeps|lines of settings|shortened form)\b/i },
  { name: "tongue-twister: known to only read", pattern: /\bknown to only read\b/i },
  { name: "stale reference to deleted Layout page or old Style panel effects", pattern: /\b(?:Layout page|Style panel (?:effect|setting))\b/i },
  { name: "phrasal verb 'take ... out of' (use remove ... from)", pattern: /\btak(?:e|es|ing|en)\b[^.!?]{0,25}\bout of\b/i },
  { name: "non-native trailing ', also ...' (use ', including' or 'even')", pattern: /,\s+also\s+(?:a|an|one|those|the|in|on|of|for|when|while|across|not|its)\b/i },
  { name: "wordy passive 'Nothing was changed' (use 'Nothing changed')", pattern: /\bNothing was changed\b/ },
  { name: "non-native 'can lack' or 'could not come here'", pattern: /\b(?:can lack|could not come here)\b/i },
  { name: "banned synonym (always ask / refuse / approval / stop allowing / never allow / ask first / never run)", pattern: /\b(always ask|refuse[ds]?|needs your approval|stop allowing|never allow|ask first|never run)\b/i },
  PI_AS_EXTENSION,
  { name: "Pi sending what the extension sends", pattern: /\bPi sends\b/ },
  { name: "internal extension leak", pattern: /\b(an extension use it|pi-notifier is)\b/i },
  { name: "inconsistent folder name (your folders / the user's folders)", pattern: /\b(your folders|the user's folders)\b/i },
  { name: "bare 'your settings' (use 'permission settings')", pattern: /\byour settings\b/i },
  { name: "technical jargon (consent / configured / hostname / exempt / provider)", pattern: /\b(consent|configured|hostname|exempt)\b|(?<!cloud )\bproviders?\b/i },
  { name: "inconsistent no-UI wording (Pi cannot ask / cannot ask the user / The user cannot be asked)", pattern: /\b(Pi cannot ask|cannot ask the user|The user cannot be asked)\b/i },
  { name: "non-native preposition 'on /<command>' (use 'in /<command>')", pattern: /\bon \/(?:permissions|toolset|notifier|super-footer|sync|copy-shortcut)\b/i },
  { name: "countable 'the texts of' (use 'items from')", pattern: /\bthe texts of\b/i },
  { name: "internal 'sync' acting as questioner", pattern: /\bsync asks\b/i },
  { name: "comma before because", pattern: /, because\b/i },
  { name: "semicolon chain", pattern: /;/ },
  { name: "double punctuation", pattern: /\.\.(?![./])|\.\)\.|!\.|\?\./ },
];

const NO_SECOND_PERSON = [{ name: "second person in model/chat reason", pattern: /\byou(?:r|rs|rself|rselves|'re|'ve|'ll|'d)?\b/i }];
const RENDERED_SHAPE = [{ name: "broken rendering around empty value", pattern: /(?:^\s|\s$|\b(?:from|named) \.|“”)/ }];

function checkText(value, label, extra = []) {
  for (const rule of [...BANNED, ...extra]) {
    assert.doesNotMatch(value, rule.pattern, `${label} broke "${rule.name}": ${value}`);
  }
}

/** Extracts string/template literal text from TypeScript source (comments stripped, code expressions inside `${...}` skipped). */
function extractLiterals(source) {
  const literals = [];
  let i = 0;
  const n = source.length;
  const skipLineComment = () => { while (i < n && source[i] !== "\n") i++; };
  const skipBlockComment = () => { i += 2; while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++; i += 2; };
  const readQuoted = (quote) => {
    let out = "";
    i++;
    while (i < n && source[i] !== quote) {
      if (source[i] === "\\") {
        const next = source[i + 1];
        out += next === "n" ? "\n" : next === "t" ? "\t" : next ?? "";
        i += 2;
      } else {
        out += source[i++];
      }
    }
    i++;
    return out;
  };
  const readTemplate = () => {
    let chunk = "";
    i++;
    while (i < n && source[i] !== "`") {
      if (source[i] === "\\") {
        const next = source[i + 1];
        chunk += next === "n" ? "\n" : next === "t" ? "\t" : next ?? "";
        i += 2;
      } else if (source[i] === "$" && source[i + 1] === "{") {
        if (chunk) literals.push(chunk);
        chunk = "";
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          if (source[i] === "/" && source[i + 1] === "/") skipLineComment();
          else if (source[i] === "/" && source[i + 1] === "*") skipBlockComment();
          else if (source[i] === "'" || source[i] === '"') literals.push(readQuoted(source[i]));
          else if (source[i] === "`") readTemplate();
          else if (source[i] === "{") { depth++; i++; }
          else if (source[i] === "}") { depth--; i++; }
          else i++;
        }
      } else {
        chunk += source[i++];
      }
    }
    if (chunk) literals.push(chunk);
    i++;
  };
  while (i < n) {
    if (source[i] === "/" && source[i + 1] === "/") skipLineComment();
    else if (source[i] === "/" && source[i + 1] === "*") skipBlockComment();
    else if (source[i] === "'" || source[i] === '"') literals.push(readQuoted(source[i]));
    else if (source[i] === "`") readTemplate();
    else i++;
  }
  return literals;
}

test("wording: WHY and BECAUSE cover the exact same Reason set and every rendered reason follows the wording standard", () => {
  // Self-test the second-person guardrail so it cannot silently miss possessive/contraction forms.
  for (const sample of ["because your saved settings", "you chose", "yours", "yourself", "you're blocked"]) {
    assert.throws(() => checkText(sample, "NO_SECOND_PERSON self-test", NO_SECOND_PERSON), /second person/);
  }

  const whyReasons = Object.keys(WHY).sort();
  const becauseReasons = Object.keys(BECAUSE).sort();
  assert.deepEqual(whyReasons, becauseReasons);

  for (const reason of whyReasons) {
    checkText(WHY[reason], `WHY[${reason}]`);
    checkText(why(reason), `why(${reason})`);
    checkText(BECAUSE[reason].replaceAll("You Shall Pass", ""), `BECAUSE[${reason}]`, NO_SECOND_PERSON);

    const decision = { kind: "deny", reason, facts: { tool: "bash", paths: [{ resolved: "/work/secret/.env", zone: "outside", access: "read" }], commands: [], network: false } };
    for (const how of ["denied", "cancelled", "unshown", "stopped", "no-ui", "strict", "rule"]) {
      const line = blocked(decision, how);
      checkText(line.replaceAll("You Shall Pass", ""), `blocked(${reason}, ${how})`, NO_SECOND_PERSON);
    }
  }

  // Extra branches of blocked() (refusedBelow, searchGlob).
  checkText(blocked({ kind: "deny", reason: "user-deny-rule", facts: { tool: "find", paths: [], commands: [], network: false, refusedBelow: "/work/private" } }, "rule"), "blocked(refusedBelow)", NO_SECOND_PERSON);
  checkText(blocked({ kind: "deny", reason: "user-deny-rule", facts: { tool: "grep", paths: [{ resolved: "/work/private/a.txt", zone: "outside", access: "read" }], commands: [], network: false, searchGlob: true } }, "rule"), "blocked(searchGlob deny)", NO_SECOND_PERSON);
  checkText(blocked({ kind: "deny", reason: "secret-path", facts: { tool: "grep", paths: [{ resolved: "/work/.env", zone: "outside", access: "read" }], commands: [], network: false, searchGlob: true } }, "rule"), "blocked(searchGlob secret)", NO_SECOND_PERSON);

  const flaggedKeys = Object.keys(FLAGGED).sort();
  assert.ok(flaggedKeys.length > 0);
  assert.deepEqual(Object.keys(FOUND).sort(), flaggedKeys, "FOUND and FLAGGED cover the exact same delegate questions");
  assert.deepEqual(Object.keys(toModel.delegate.questions).sort(), flaggedKeys, "delegate.questions and FLAGGED stay in 1:1 parity");
  for (const key of flaggedKeys) {
    checkText(FOUND[key], `FOUND[${key}]`);
    checkText(FLAGGED[key], `FLAGGED[${key}]`, NO_SECOND_PERSON);
  }
  for (const [key, value] of Object.entries(NO_ANSWER)) checkText(value, `NO_ANSWER[${key}]`);
  for (const canAsk of [true, false]) {
    const decision = { kind: "deny", reason: "no-command-rule", facts: { tool: "bash", paths: [], commands: [], network: false } };
    checkText(refusedByDelegate(decision, flaggedKeys, "call-1", canAsk), `refusedByDelegate(canAsk=${canAsk})`);
  }

  // Audit-log reasons (all WHY reasons + sandbox-site + tool-set:*) and every logged user answer dynamically.
  assert.equal(text.page.log.why(""), "");
  for (const reason of [...whyReasons, "sandbox-site", "tool-set:read-only", "tool-set:"]) {
    const rendered = text.page.log.why(reason);
    assert.notEqual(rendered, reason, `log.why must translate ${reason}`);
    checkText(rendered, `log.why(${reason})`);
  }
  assert.match(text.page.log.line({ time: "2026-11-20T12:00:00Z", outcome: "deny", by: "default", reason: "tool-set:read-only", summary: "write" }, Date.parse("2026-11-20T13:00:00Z")), /\btool set\b/);
  assert.match(text.page.log.headline({ time: "2026-11-20T12:00:00Z", outcome: "deny", by: "default", reason: "tool-set:read-only", summary: "write" }, Date.parse("2026-11-20T13:00:00Z")), /the tool set blocked it/);
  const answeredKeys = Object.keys(ANSWERED);
  for (const required of ["once", "session", "always", "scripts", "sandbox", "folders", "look", "assignable", "approved", "deny", "deny-stop", "no", "cancel"]) {
    assert.ok(answeredKeys.includes(required), `ANSWERED covers logged user answer "${required}"`);
  }
  for (const answer of answeredKeys) {
    const headline = text.page.log.headline({ time: "2026-11-20T12:00:00Z", outcome: "allow", by: "user", answer, summary: "ls" }, Date.parse("2026-11-20T13:00:00Z"));
    assert.doesNotMatch(headline, /you answered$/, `answer "${answer}" should not fall back to generic text`);
    checkText(headline, `log.headline(answer=${answer})`);
  }

  // Other chat-visible refusal and sandbox-note strings in model-copy.ts.
  for (const [label, value, thirdPerson] of [
    ["toModel.unopenable", toModel.unopenable, true],
    ["toModel.hidden.gone", toModel.hidden.gone, false],
    ["toModel.hidden.path", toModel.hidden.path, false],
    ["toModel.hidden.unsafe", toModel.hidden.unsafe, false],
    ["toModel.approval.settled", toModel.approval.settled, true],
    ["toModel.approval.unknown", toModel.approval.unknown, true],
    ["toModel.approval.noScreen", toModel.approval.noScreen, false],
    ["toModel.approval.allowed(empty)", toModel.approval.allowed("   "), true],
    ["toModel.approval.allowed(no period)", toModel.approval.allowed("Check logs"), true],
    ["toModel.approval.allowed(period)", toModel.approval.allowed("Check logs."), true],
    ["toModel.approval.blocked", toModel.approval.blocked("The rule blocks it."), true],
    ["toModel.approval.refused(no period)", toModel.approval.refused("Wait for review"), true],
    ["toModel.approval.refused(period)", toModel.approval.refused("Wait for review."), true],
    ["toModel.approval.refused(empty)", toModel.approval.refused("   "), true],
    ["toModel.readOnlySiteRefused", toModel.readOnlySiteRefused, true],
    ["toModel.note", toModel.note("ls", "ok"), true],
    ["toModel.secretsClosed", toModel.secretsClosed, false],
    ["toModel.refusedStopped", toModel.refusedStopped, true],
    ["toModel.secretsStopped", toModel.secretsStopped, false],
    ["toolsets.toModel.notInSet", toolsetWords.toModel.notInSet("edit", "read-only"), false],
    ["toolsets.toModel.bashOff", toolsetWords.toModel.bashOff("chat-only"), false],
    ["toolsets.toModel.notReadOnly", toolsetWords.toModel.notReadOnly("read-only"), false],
    ["toolsets.toModel.cannotCheck", toolsetWords.toModel.cannotCheck, true],
  ]) {
    checkText(thirdPerson ? value.replaceAll("You Shall Pass", "") : value, label, thirdPerson ? NO_SECOND_PERSON : []);
  }
  assert.match(toModel.approval.refused("Wait for review"), /Their reason: Wait for review\. Do not try/);
  assert.doesNotMatch(toModel.approval.refused("   "), /Their reason:/);
  assert.equal(toModel.approval.allowed("Check logs"), "The user allowed it. Make the very same call again now. It runs once. The user added this note: Check logs.");
  assert.equal(toModel.approval.allowed("Check logs."), "The user allowed it. Make the very same call again now. It runs once. The user added this note: Check logs.");
  assert.equal(toModel.approval.allowed("   "), "The user allowed it. Make the very same call again now. It runs once.");
  const deniedDecision = { kind: "deny", reason: "no-command-rule", facts: { tool: "bash", paths: [], commands: [], network: false } };
  assert.match(blocked(deniedDecision, "denied", "Wait for review"), /Their reason: Wait for review\. Do not try/);
  assert.match(blocked(deniedDecision, "denied", "Wait for review."), /Their reason: Wait for review\. Do not try/);
  assert.doesNotMatch(blocked(deniedDecision, "denied", "   "), /Their reason:/);
  for (const how of ["strict", "rule", "no-ui"]) {
    for (const rule of [
      ruleFor({ prefix: ["git", "push"] }),
      ruleFor({ prefix: ["git", "push", "origin", "main"], decision: "allow" }),
      ruleFor({ exact: "rm -rf /tmp/x" }),
      ruleFor({ scripts: "/work/scripts" }, "/work"),
    ]) {
      checkText(blocked(deniedDecision, how, undefined, rule).replaceAll("You Shall Pass", ""), `blocked(${how}, overruled)`, NO_SECOND_PERSON);
    }
  }
  for (const why of ["unreadable", "lost", "newer"]) {
    checkText(text.entry.paused(why), `entry.paused(${why})`, NO_SECOND_PERSON);
  }
});

test("wording: parameterized copy functions render whole sentences across edge values (0, 1, many, punctuation)", () => {
  // onlyMac (standalone toast) vs onlyMacReason (Told fragment): never produces `(Sentence.).`.
  assert.equal(sandboxText.sandbox.onlyMac, "For now, the sandbox works only on macOS.");
  assert.equal("broken" in sandboxText.sandbox, false, "dead sandbox.broken copy stays deleted");
  for (const reason of [sandboxText.sandbox.gone, sandboxText.sandbox.notStarted, sandboxText.sandbox.onlyMacReason, ours("Rate limit exceeded.")]) {
    checkText(sandboxText.sandbox.notRun(reason), `sandbox.notRun(${reason})`);
    checkText(text.status.sandboxOff(reason), `status.sandboxOff(${reason})`);
    checkText(text.page.rows.sandboxChanged(true, true, reason), `rows.sandboxChanged(${reason})`);
  }
  // The tools' row: no tools, one, many; how many are set always, the other parts only when they are not 0.
  assert.equal(text.page.rows.toolsValue(0, 0, 0, 0), "0 tools");
  assert.equal(text.page.rows.toolsValue(1, 0, 0, 1), "1 tool · 0 set · 1 not set");
  assert.equal(text.page.rows.toolsValue(29, 25, 0, 4), "29 tools · 25 set · 4 not set");
  assert.equal(text.page.rows.toolsValue(3, 1, 1, 1, 1), "3 tools · 1 set · 1 for this session · 1 not set · 1 suggested by a model");
  // A note about a site: no command running any more, one, several; a yes and a no.
  for (const allowed of [true, false]) {
    for (const commands of [[], ["curl -sI https://a.b"], ["curl -sI https://a.b", "npm test\nnpm run lint"]]) {
      const rendered = toModel.siteNote("a.b", allowed, commands, "use the mirror");
      checkText(rendered, `toModel.siteNote(${allowed}, ${commands.length})`);
      assert.doesNotMatch(rendered, /:\n\n|\. \./, "no mark is left without what it introduces");
      assert.match(rendered, commands.length === 1 ? /this command/ : commands.length ? /these commands/ : /in the sandbox and/);
      assert.match(rendered, allowed ? /allowed a\.b .*added a note/s : /did not allow a\.b .*gave a reason/s);
    }
  }
  // A look that failed: each stored reason, none, and a service's words that end in a period of their own.
  for (const stored of [...Object.keys(LOOK_ENDED), undefined, "Rate limit exceeded.", "Unauthorized!", "失败。"]) {
    const ended = delegateText.investigation.why(stored);
    checkText(delegateText.investigation.failed("frob", ended), `investigation.failed(${stored})`);
    checkText(delegateText.investigation.failedHere("frob", ended), `investigation.failedHere(${stored})`);
    checkText(delegateText.investigation.failedOn("frob", "2026-11-07T02:51:00Z", ended), `investigation.failedOn(${stored})`);
  }

  // trust.stillRefused: added=false must not start with "However,".
  for (const added of [true, false]) {
    for (const saved of [true, false]) {
      for (const refused of ["/tmp/sub", "/tmp"]) {
        const rendered = text.trust.stillRefused("/tmp/sub", refused, saved, added);
        checkText(rendered, `trust.stillRefused(added=${added}, saved=${saved}, refused=${refused})`);
        if (!added) assert.doesNotMatch(rendered, /^However\b/, rendered);
      }
    }
  }

  // transfer.leftOut: 0, 1, 2, 3 paths.
  assert.equal(rulesText.transfer.leftOut([]), "");
  assert.equal(rulesText.transfer.leftOut(["/"]), " Not loaded because it is too broad to allow all at once: /.");
  assert.equal(rulesText.transfer.leftOut(["/", "/Users"]), " Not loaded because they are too broad to allow all at once: / and /Users.");
  assert.equal(rulesText.transfer.leftOut(["/", "/Users", "/etc"]), " Not loaded because they are too broad to allow all at once: /, /Users and /etc.");

  // investigation.start: singular vs plural.
  assert.match(delegateText.investigation.start("m", true, 1), /^Read it with the current model: m$/);
  assert.match(delegateText.investigation.start("m", false, 1), /^Read it with m$/);
  assert.match(delegateText.investigation.start("m", true, 3), /^Read them with the current model: m$/);
  assert.match(delegateText.investigation.start("m", false, 3), /^Read them with m$/);

  // log.headline: invalid timestamp must not leave a leading space.
  const badHeadline = text.page.log.headline({ time: "not-a-date", outcome: "allow", by: "rule", summary: "ls" }, 0);
  assert.equal(badHeadline.startsWith(" "), false, badHeadline);

  // log.remembered: plain subject capitalized, backticked command intact, singular/plural verb agreement.
  assert.equal(text.page.log.remembered({ kind: "tool", tool: "search" }, false), "Saved. The tool search is allowed without asking.");
  assert.equal(text.page.log.remembered({ kind: "command", prefix: ["npm", "test"] }, true), "Saved. `npm test` is allowed without asking in this project.");
  assert.equal(text.page.log.remembered({ kind: "command-exact", command: "echo hi" }, false), "Saved. This exact command is allowed without asking.");
  assert.equal(text.page.log.remembered({ kind: "scripts", path: "/work/scripts" }, false), "Saved. The scripts in /work/scripts are allowed without asking.");
  assert.equal(text.page.log.remembered({ kind: "directory", path: "/work/notes", access: "read" }, false), "Saved. Reading /work/notes is allowed without asking.");
  assert.equal(sandboxText.page.sites(0, false), "Sites it can download from: package sites");
  assert.equal(sandboxText.page.sites(2, false), "Sites it can download from: package sites, and 2 more");
  assert.equal(sandboxText.page.sites(0, true), "Sites it can download from: all recommended sites");
  assert.equal(sandboxText.page.sites(2, true), "Sites it can download from: all recommended sites, and 2 more");
  assert.equal(delegateText.investigation.decide.line(["frob"]), "review model suggestion for frob");
  assert.equal(delegateText.investigation.decide.line(["a", "b"]), "review model suggestions for a and b");

  // transfer.exported: 0, 1, 2 dated permissions.
  for (const dated of [0, 1, 2]) checkText(rulesText.transfer.exported("rules.json", dated), `transfer.exported(${dated})`);

  // sandbox.guide.confirm & guide helpers: empty, singular and plural combinations.
  assert.match(sandboxText.guide.sites(["Go", "Docker images"]), /uses Go and Docker images\./);
  assert.match(sandboxText.guide.sites(["Go", "Ruby", "Docker images"]), /uses Go, Ruby and Docker images\./);
  // Asked, not said: a variable may already be kept for the commands.
  assert.match(sandboxText.guide.variables(["GH_TOKEN"]), /^This environment variable can hold a password or key\. Should commands in the sandbox see it\?\nGH_TOKEN$/);
  assert.match(sandboxText.guide.variables(["GH_TOKEN", "AWS_KEY"]), /^These environment variables can hold passwords or keys\. Should commands in the sandbox see them\?\nGH_TOKEN, AWS_KEY$/);
  assert.equal(sandboxText.guide.keepOut(1), "Hide it");
  assert.equal(sandboxText.guide.keepOut(2), "Hide all of them");
  assert.equal(sandboxText.guide.onWithoutCaches(1), "Turn it on, without this cache folder");
  assert.equal(sandboxText.guide.onWithoutCaches(2), "Turn it on, without these cache folders");
  for (const caches of [[], ["~/.npm"], ["~/.npm", "~/.cargo"]]) {
    for (const groups of [[], ["Go"], ["Go", "Docker images"], ["Go", "Ruby", "Docker images"]]) {
      for (const hidden of [0, 1, 3]) {
        const rendered = sandboxText.guide.confirm(caches, groups, hidden);
        checkText(rendered, `guide.confirm(${caches.length},${groups.length},${hidden})`);
        if (caches.length === 1) assert.match(rendered, /this cache folder, .*~\/\.npm\./);
        if (caches.length > 1) assert.match(rendered, /these cache folders, .*~\/\.cargo\./);
        if (groups.length === 2) assert.match(rendered, /sites for Go and Docker images,/);
      }
    }
  }

  // Edge values for shared, permissions, delegate, rules, toolsets, super-footer, notifier, copy-shortcut.
  for (const why of ["denied", "long", "read-only", "full", "gone", "other"]) {
    checkText(sharedWords.pick.folderNotMade("/work", why), `shared.pick.folderNotMade(${why})`);
  }
  for (const confirm of [true, false]) {
    checkText(text.prompt.overruled(ruleFor({ prefix: ["git", "push"] }), confirm), `prompt.overruled(prefix, ${confirm})`);
    checkText(text.prompt.overruled(ruleFor({ exact: "rm -rf /tmp/x" }), confirm), `prompt.overruled(exact, ${confirm})`);
    checkText(text.prompt.overruled(ruleFor({ scripts: "/work/scripts" }, "/work"), confirm), `prompt.overruled(scripts, ${confirm})`);
  }
  for (const allowed of [0, 1, 2]) {
    for (const asked of [1, 2]) checkText(text.page.commands.inLog(allowed, asked), `page.commands.inLog(${allowed}, ${asked})`);
  }
  checkText(text.page.commands.notAllowed(1), "page.commands.notAllowed(1)");
  checkText(text.page.commands.notAllowed(2), "page.commands.notAllowed(2)");
  checkText(text.page.commands.notOneCommand("git add . && git push"), "page.commands.notOneCommand");
  for (const on of [true, false]) {
    for (const session of [true, false]) {
      for (const saved of [true, false]) {
        for (const enabled of [true, false]) {
          for (const running of [true, false]) {
            checkText(text.command.passSandboxSet(on, session, saved, enabled, running), `command.passSandboxSet(${on},${session},${saved},${enabled},${running})`);
          }
        }
      }
    }
  }
  for (const shortcut of [true, false]) {
    for (const instructions of [true, false]) {
      checkText(toolsetWords.page.backToHelp("read-only", { shortcut, instructions }), `toolsets.backToHelp(${shortcut},${instructions})`);
      checkText(toolsetWords.page.resetHelp({ shortcut, instructions }), `toolsets.resetHelp(${shortcut},${instructions})`);
    }
  }
  for (const added of [[], ["Git"], ["Git", "NAS"], ["Git", "NAS", "Backup"]]) {
    checkText(syncWords.session.sent(added), `sync.session.sent(${added.length})`);
    checkText(syncWords.session.nextTurn(added), `sync.session.nextTurn(${added.length})`);
    checkText(syncWords.session.busy(added), `sync.session.busy(${added.length})`);
    checkText(syncWords.session.failed(added), `sync.session.failed(${added.length})`);
  }
  for (const count of [1, 2]) {
    for (const each of [false, true]) checkText(syncWords.location.sessions.pick.project(count, 1, count, "Repo", each), `sync.pick.project(${count},${each})`);
    checkText(syncWords.location.branches.others(count), `sync.branches.others(${count})`);
  }
  const branches = syncWords.location.branches;
  for (const missing of [undefined, "gone", "new"]) {
    for (const mine of [false, true]) {
      for (const picked of [false, true]) {
        checkText(branches.help(mine, picked, missing), `sync.branches.help(${mine},${picked},${missing})`);
        if (mine || picked || missing) checkText(branches.value(mine, false, picked, missing), `sync.branches.value(${mine},${picked},${missing})`, RENDERED_SHAPE);
      }
    }
  }
  assert.equal(branches.value(false, false, false, undefined), "", "a branch that is nothing of these has no value");
  assert.equal(branches.value(true, true, true, undefined), "this computer, default, selected");
  for (const text of [branches.gone("dev", "Repo"), branches.missing("dev", "Repo"), branches.created("dev", "main"), branches.taken("dev", "Repo"), branches.createdNotSaved("dev", "main", "/x/sync.json"),
    branches.remove.title("dev", "Repo"), branches.remove.message("Repo"), branches.deleted("dev", "Repo"), branches.moved("dev", "Repo"), branches.create.title("main")]) checkText(text, "sync.branches");
  assert.equal(syncWords.location.title("Home", ""), "Home");
  assert.equal(syncWords.location.title("Home", "git@host:a/b.git"), "Home  git@host:a/b.git");
  checkText(syncWords.location.sessions.pick.unread("Repo", "NETWORK"), "sync.pick.unread");
  for (const side of ["local", "remote"]) {
    for (const why of ["link", "unreadable"]) {
      const root = syncWords.sync.sessionProblem(side, "", why, "Repo");
      const folder = syncWords.sync.sessionProblem(side, "proj", why, "Repo");
      const file = syncWords.sync.sessionProblem(side, "proj/a.jsonl", why, "Repo");
      for (const [label, rendered] of [["root", root], ["folder", folder], ["file", file]]) {
        assert.doesNotMatch(rendered, /  /, `${label} must not contain double spaces: ${rendered}`);
        checkText(rendered, `sync.sessionProblem(${side},${label},${why})`);
      }
      assert.doesNotMatch(folder, /because it /, `folder problem must not use singular "it" after plural "sessions": ${folder}`);
    }
  }
  for (const bad of ["", "   ", "CON"]) {
    checkText(sharedWords.pick.badFolderName(bad), `shared.pick.badFolderName(${JSON.stringify(bad)})`, RENDERED_SHAPE);
  }
  assert.match(sharedWords.pick.badFolderName(""), /^That cannot be a folder name/);
  for (const empty of [undefined, "", "   "]) {
    assert.equal(toolsetWords.page.key(empty), "Shortcut: none");
    assert.equal(toolsetWords.page.instructions(empty), "Instructions for Pi: none");
  }
  const unlabeled = syncWords.location.sessions.pick.sessionLabel(undefined, undefined, false);
  assert.equal(unlabeled.startsWith(" "), false, `missing time must not leave leading spaces: "${unlabeled}"`);
  assert.equal(unlabeled, "(no messages)");
  assert.equal(syncWords.location.sessions.pick.sessionLabel(undefined, "", false), "(no messages)");
  assert.equal(syncWords.location.sessions.pick.sessionLabel(undefined, "   ", true), "(no messages) (this session)");
  assert.match(syncWords.location.sessions.pick.sessionLabel(Date.UTC(2026, 11, 18, 12, 0), "fix tests", true), /  fix tests \(this session\)$/);
  assert.ok(
    notifierWords.adapters.notLoadedHelp("todo", "yours").includes(`“${notifierWords.connect.sameAs("todo")}”`),
    "notLoadedHelp must quote the exact sameAs button label",
  );
  assert.equal(sharedWords.page.batch.withTitle(1), "Choose what to do with the selected item");
  assert.equal(sharedWords.page.batch.withTitle(3), "Choose what to do with the selected items (3)");
  assert.equal(sharedWords.prompt.covers([]), "This covers:");
  assert.equal(sharedWords.prompt.covers(["A"]), "“A” covers:");
  assert.equal(sharedWords.prompt.covers(["A", "B"]), "“A” and “B” cover:");
  assert.equal(sharedWords.prompt.covers(["A", "B", "C"]), "“A”, “B” and “C” cover:");

  assert.equal(labelFor({ choice: "assignable", names: ["A", "B", "C"] }, { category: "command", offers: [], files: [] }), "Allow, and let commands start with A, B and C");
  assert.match(text.page.batch.changeTitle(["a"]), /^Change 1 selected item to:\n\na$/);
  assert.match(text.page.batch.changeTitle(["b", "a"]), /^Change 2 selected items to:\n\na, b$/);

  assert.equal(delegateText.delegate.thinking("", "ls"), "Approve for me is deciding about ls");
  assert.equal(delegateText.delegate.thinking("m", "ls"), "Approve for me is asking m about ls");
  assert.match(delegateText.delegate.consent("openai", "gpt-5", false), /^Switch Approve for me to openai\/gpt-5\?/);
  checkText(delegateText.delegate.consent("openai", "gpt-5", false), "delegate.consent(turningOn=false)");
  assert.equal(text.status.looking([]), "");
  assert.equal(text.status.looking(["a"]), "reading a's code");
  assert.equal(text.status.looking(["a", "b"]), "reading the code of a and b");
  assert.equal(text.status.looking(["a", "b", "c"]), "reading the code of a, b and c");
  assert.equal(text.status.sandboxHeld(["a"]), "sandbox paused (cannot enforce rule for a)");
  assert.equal(text.status.sandboxHeld(["a", "b"]), "sandbox paused (cannot enforce rules for a and b)");
  assert.equal(sandboxText.sandbox.heldReason(["a"]), "it cannot enforce the rule for a");
  assert.equal(sandboxText.sandbox.heldReason(["a", "b"]), "it cannot enforce the rules for a and b");
  const threeFound = delegateText.delegate.found(["relevant", "no_egress", "no_loss"]);
  assert.equal((threeFound.match(/, and /g) ?? []).length, 1, threeFound);
  const threeRefused = refusedByDelegate({ kind: "deny", reason: "no-command-rule", facts: { tool: "bash", paths: [], commands: [], network: false } }, ["relevant", "no_egress", "no_loss"], "c1", true);
  assert.equal((threeRefused.match(/, and /g) ?? []).length, 1, threeRefused);
  assert.match(delegateText.investigation.consent(["t"], ["/a", "/b", "/c"], "m", "low"), /from \/a, \/b and \/c\./);
  assert.match(delegateText.investigation.consent(["t1", "t2"], ["~/ext"], "m", "low"), /folders inside it,/);
  assert.match(delegateText.investigation.consent(["t1", "t2"], ["~/ext", "~/other"], "m", "low"), /folders inside them,/);
  assert.equal(delegateText.investigation.cannotLook(["a"]), "Not read because a has no code of its own.");
  assert.equal(delegateText.investigation.cannotLook(["a", "b"]), "Not read because these tools have no code of their own: a, b.");
  assert.match(delegateText.investigation.startedSeveral(1), /^Reading the code of 1 tool in the background\./);
  assert.match(delegateText.investigation.startedSeveral(3), /^Reading the code of 3 tools in the background\./);
  assert.equal(delegateText.investigation.lookSelected(1), "Let a model read the code of the selected tool (1)…");
  assert.equal(delegateText.investigation.lookSelected(2), "Let a model read the code of the selected tools (2)…");
  assert.equal(delegateText.investigation.useSelected(1), "Use the suggestion for selected (1)…");
  assert.equal(delegateText.investigation.useSelected(2), "Use the suggestions for selected (2)…");
  assert.match(delegateText.investigation.decide.chosenTitle([{ tool: "a", paths: [], outdated: false }]), /^Use the suggestion for a:/);
  assert.match(delegateText.investigation.decide.chosenTitle([{ tool: "a", paths: [], outdated: false }, { tool: "b", paths: [], outdated: false }]), /^Use the suggestions for 2 tools:/);
  assert.equal(delegateText.investigation.decide.outdated(["a"]), "Not accepted because a changed after its code was read. Read its code again first.");
  assert.equal(delegateText.investigation.decide.outdated(["a", "b"]), "Not accepted because these tools changed after their code was read: a, b. Read their code again first.");
  assert.match(rulesText.transfer.unreadable("f.json", ["line 1"]), /because one of its rules has a problem\./);
  assert.match(rulesText.transfer.unreadable("f.json", ["l1", "l2"]), /because some of its rules have a problem\./);

  assert.equal(toolsetWords.setsProblem(["bad"]), "This saved tool set cannot be read and is not offered: bad.");
  assert.equal(toolsetWords.setsProblem(["a", "b"]), "These saved tool sets cannot be read and are not offered: a, b.");
  assert.equal(toolsetWords.page.look(0), "Read the code of selected tools");
  assert.equal(toolsetWords.page.look(1), "Read the code of 1 tool");
  assert.equal(toolsetWords.page.look(3), "Read the code of 3 tools");

  assert.equal(footerWords.check.settingsUnknown(["a"]), "Setting that Super Footer does not know: a.");
  assert.equal(footerWords.check.settingsUnknown(["a", "b"]), "Settings that Super Footer does not know: a, b.");
  assert.equal(footerWords.check.drawFailed("boom."), "The last frame failed, so the footer shows one plain line (boom).");
  assert.equal(footerWords.check.drawFailed(""), "The last frame failed, so the footer shows one plain line.");
  assert.equal(footerWords.notices.newSegments(["a.b"]), "Super Footer now shows an item from another extension: a.b.");
  assert.equal(footerWords.notices.newSegments(["a.b", "c.d"]), "Super Footer now shows items from other extensions: a.b, c.d.");
  assert.match(footerWords.notices.unknownSettings("f", ["a"]), /does not know this setting in f: a\./);
  assert.match(footerWords.notices.unknownSettings("f", ["a", "b"]), /does not know these settings in f: a, b\./);
  assert.equal(footerWords.settings.stateEffects("activity", ["a", "b", "c"]), "effects of activity must give a, b or c as true or false");
  assert.equal(footerWords.settings.effects(["a", "b", "c"]), "effects must give a, b or c as true or false");
  assert.equal(footerWords.settings.ends(["outer", "inner"], ["a", "b", "c"]), "ends must give outer and inner one of a, b or c");
  checkText(footerWords.settings.fillColor(["own", "gray", "red"], ["saturation", "lightness"], 100), "footer.settings.fillColor");
  assert.equal(footerWords.settings.inPresetStart("custom", "bad"), "in presets.custom.start, bad");
  assert.match(footerWords.settings.format("git.branch", { kind: "unknown", name: "x" }, ["branch"]), /Its value is \{branch\}$/);
  assert.match(footerWords.settings.format("git.lines", { kind: "unknown", name: "x" }, ["added", "removed"]), /Its values are \{added\}, \{removed\}$/);
  assert.match(footerWords.settings.format("git.branch", { kind: "noValue" }, ["branch"]), /Use \{branch\}$/);
  assert.match(footerWords.settings.format("git.lines", { kind: "noValue" }, ["added", "removed"]), /Use at least one of \{added\}, \{removed\}$/);
  for (const runs of [[], ["pr"], ["pr", "runtime"], ["a", "b", "c"]]) {
    checkText(footerWords.check.trusted("/proj", runs), `footer.check.trusted(${runs.length})`);
    checkText(footerWords.check.notTrusted(runs), `footer.check.notTrusted(${runs.length})`);
  }
  assert.match(footerWords.check.trusted("/proj", []), /^No trusted project module runs here\./);
  assert.match(footerWords.check.trusted("/proj", ["a", "b", "c"]), /^a, b and c run programs/);

  // notifier adapter issues, dropped entries, and singular/plural edge values.
  for (const issue of [
    { kind: "not-json" },
    { kind: "wrong-version" },
    { kind: "bad-source" },
    { kind: "source-mismatch", name: "claude" },
    { kind: "bad-lists" },
    { kind: "folder-broken-link" },
    { kind: "folder-unreadable" },
    { kind: "too-big", kilobytes: 64 },
    { kind: "unreadable" },
  ]) {
    const rendered = notifierWords.adapters.issue(issue);
    assert.equal(typeof rendered, "string", `notifier.adapters.issue(${issue.kind})`);
    checkText(rendered, `notifier.adapters.issue(${issue.kind})`);
    assert.doesNotMatch(rendered, /\bE[A-Z]{3,}\b/, rendered);
  }
  for (const entry of [
    { section: "dialogs", at: 0, kind: "bad-dialog" },
    { section: "events", at: 0, kind: "bad-event" },
    { section: "events", at: 1, kind: "wrong-event" },
    { section: "events", at: 2, kind: "missing-fields" },
    { section: "events", at: 3, kind: "too-many", limit: 16 },
  ]) {
    const rendered = notifierWords.adapters.droppedEntry(entry);
    assert.equal(typeof rendered, "string", `notifier.adapters.droppedEntry(${entry.section}:${entry.kind})`);
    checkText(rendered, `notifier.adapters.droppedEntry(${entry.section}:${entry.kind})`);
  }
  assert.equal(notifierWords.eventCount(1), "1 event");
  assert.equal(notifierWords.eventCount(2), "2 events");
  assert.match(notifierWords.check.rexWait(1), /1 second\./);
  assert.match(notifierWords.check.rexWait(3), /3 seconds\./);
  checkText(notifierWords.sentByAbsent(["foo"]), "notifier.sentByAbsent(1)");
  checkText(notifierWords.sentByAbsent(["foo", "bar"]), "notifier.sentByAbsent(2)");
  checkText(notifierWords.yourSounds.soundHelp, "notifier.yourSounds.soundHelp");
  checkText(notifierWords.yourSounds.pickHelp, "notifier.yourSounds.pickHelp");
  assert.doesNotMatch(notifierWords.yourSounds.pickHelp, /Enter/i, "sound picker help must not say Enter only plays");

  // sync copy edge values: singular/plural, GitHub vs non-GitHub token errors, preview lines.
  assert.match(syncWords.sync.done(1, 1), /1 file changed on this computer\. Run \/reload to use it\.$/);
  assert.match(syncWords.sync.done(2, 2), /2 files changed on this computer\. Run \/reload to use them\.$/);
  assert.match(syncWords.sync.done(3, 1), /3 files changed on this computer\. Run \/reload to use 1 of them\.$/);
  assert.equal(syncWords.sync.done(1, 0), "Synced. 1 file changed on this computer.");
  assert.equal(syncWords.sync.done(0, 0, true), "Synced with the other locations. Nothing changed on this computer.");
  assert.equal(syncWords.sync.changedHere(2, 2), "2 files changed on this computer. Run /reload to use them.");
  assert.equal(syncWords.templates.add(1), "Add the selected item (1)");
  assert.equal(syncWords.templates.add(2), "Add the selected items (2)");
  assert.match(syncWords.questions.fields("s.json", "Repo", ["theme"]), /Which value do you want to keep\?/);
  assert.match(syncWords.questions.fields("s.json", "Repo", ["theme", "model"]), /Which values do you want to keep\?/);
  assert.equal(syncWords.questions.keepHereValues(1), "Keep the value on this computer");
  assert.equal(syncWords.questions.keepHereValues(2), "Keep the values on this computer");
  assert.equal(syncWords.questions.useThereValues("Repo", 1), "Use the value on Repo");
  assert.equal(syncWords.questions.useThereValues("Repo", 2), "Use the values on Repo");
  for (const count of [1, 2]) {
    for (const [label, rendered] of [
      [`sync.goneThere(${count})`, syncWords.questions.goneThere(count, "Repo")],
      [`sync.goneHere(${count})`, syncWords.questions.goneHere(count, "Repo")],
      [`sync.removeAllHere(${count})`, syncWords.questions.removeAllHere(count)],
      [`sync.putAllBack(${count})`, syncWords.questions.putAllBack("Repo", count)],
      [`sync.removeAllThere(${count})`, syncWords.questions.removeAllThere("Repo", count)],
      [`sync.restoreAllHere(${count})`, syncWords.questions.restoreAllHere(count)],
    ]) {
      checkText(rendered, label);
    }
  }
  assert.match(syncWords.signIn.notAccepted("Repo", true), /Read and write for Contents/);
  assert.doesNotMatch(syncWords.signIn.notAccepted("Repo", false), /Contents/);
  assert.match(syncWords.signIn.nameNotAccepted("Repo", "work", true), /\. Choose another name\.$/);
  assert.match(syncWords.signIn.nameNotAccepted("Repo", "work", false), /\. Return to the previous page to sign in another way\.$/);
  checkText(syncWords.signIn.userNotOneLine, "sync.signIn.userNotOneLine", RENDERED_SHAPE);
  checkText(syncWords.signIn.notAccepted("Repo", true), "sync.signIn.notAccepted(github=true)");
  checkText(syncWords.signIn.notAccepted("Repo", false), "sync.signIn.notAccepted(github=false)");
  checkText(syncWords.sync.heldPlanned("a.txt"), "sync.heldPlanned");
  checkText(syncWords.sync.planned.conflict("a.txt", "Repo"), "sync.planned.conflict");
  // Every extension covered by the pi-lot-pack sync template is named in its description, and retired copy stays deleted.
  const packTemplate = TEMPLATES.find((template) => template.id === "pi-lot-pack");
  assert.ok(packTemplate);
  const packHelp = syncWords.templates.help["pi-lot-pack"];
  const packLabels = { "super-footer": "Super Footer", notifier: "Notifier", "notifier-adapters": "adapters", "copy-shortcut": "Copy Shortcut", toolsets: "Tool sets" };
  assert.deepEqual(
    packTemplate.items.map((item) => item.id).sort(),
    Object.keys(packLabels).sort(),
    "packLabels and pi-lot-pack template items must stay in 1:1 parity",
  );
  for (const item of packTemplate.items) {
    assert.ok(packHelp.includes(packLabels[item.id]), `pi-lot-pack template help misses "${packLabels[item.id]}": ${packHelp}`);
  }
  assert.equal("unreachable" in syncWords.location, false, "dead sync.location.unreachable stays deleted");
  assert.equal("notSaved" in syncWords.location, false, "dead sync.location.notSaved stays deleted");
  assert.equal("same" in syncWords.sync.planned, false, "dead sync.sync.planned.same stays deleted");

  // notifier default titles: no dangling separator when the prompt is empty; an event an extension sends has its title.
  for (const [event, template] of Object.entries(notifierWords.defaultTitles)) {
    const emptyTitle = renderTemplate(template, { event, prompt: "", title: "" }, template);
    assert.doesNotMatch(emptyTitle, /[-·]\s*$/, `${event} empty title: "${emptyTitle}"`);
    const filledTitle = renderTemplate(template, { event, prompt: "fix tests", title: "Allow npm test?" }, template);
    const sent = event === "permission" || event === "subagent_complete";
    assert.ok(filledTitle.includes(sent ? "Allow npm test?" : "fix tests"), `${event} filled title: "${filledTitle}"`);
    const eventTitle = notifierWords.eventTitle(notifierWords.events[event].when);
    assert.ok((eventTitle.match(/\bPi\b/g) ?? []).length <= 1, `repeated Pi in eventTitle(${event}): ${eventTitle}`);
    checkText(eventTitle, `notifier.eventTitle(${event})`);
  }
  for (const [label, value] of [
    ["copyShortcut.copied", copyShortcutWords.copied],
    ["copyShortcut.unsupported", copyShortcutWords.unsupported("ctrl+y")],
    ["copyShortcut.piKey", copyShortcutWords.piKey("ctrl+c")],
  ]) {
    checkText(value, label);
  }

  // Main page help lines fit one line at 80 columns (<= 76 chars).
  for (const [key, help] of Object.entries(text.page.rows).filter(([key]) => key.endsWith("Help"))) {
    assert.ok(help.length <= 76, `${key}: ${help.length} chars (${help})`);
  }
  for (const [key, help] of [
    ["minimal", footerWords.menu.presets.minimal.help],
    ["balanced", footerWords.menu.presets.balanced.help],
    ["detailed", footerWords.menu.presets.detailed.help],
    ["dashboard", footerWords.menu.presets.dashboard.help],
    ["custom", footerWords.menu.customRow.help],
    ["web", footerWords.web.row.help],
    ["nerdFont", footerWords.menu.nerdFont.help],
    ["commands", footerWords.menu.commands.help],
    ["check", footerWords.menu.check.help],
  ]) {
    assert.ok(help.length <= 76, `super-footer.${key}: ${help.length} chars (${help})`);
  }
  for (const [key, help] of [
    ["allHelp", notifierWords.allHelp],
    ["inFront.soundHelp", notifierWords.inFront.soundHelp],
    ["inFront.notificationHelp", notifierWords.inFront.notificationHelp],
    ["connect.help", notifierWords.connect.help],
    ["connect.anotherHelp", notifierWords.connect.anotherHelp],
    ["check.help", notifierWords.check.help],
    ["yourSounds.help", notifierWords.yourSounds.help],
    ...Object.entries(notifierWords.events).map(([event, entry]) => [`events.${event}`, entry.help]),
  ]) {
    assert.ok(help.length <= 76, `notifier.${key}: ${help.length} chars (${help})`);
  }
  for (const [key, help] of [
    ["atStart.help", syncWords.atStart.help],
    ["syncNow.help", syncWords.syncNow.help],
    ["preview.help", syncWords.preview.help],
    ["addLocation.help", syncWords.addLocation.help],
    ["locationHelp(git)", syncWords.locationHelp("git")],
    ["locationHelp(fs)", syncWords.locationHelp("fs")],
    ["shareOnServerHelp", syncWords.addLocation.shareOnServerHelp],
    ["signIn.key.help", syncWords.signIn.key.help],
  ]) {
    assert.ok(help.length <= 76, `sync.${key}: ${help.length} chars (${help})`);
  }
  for (const [key, help] of [
    ["normalHelp", toolsetWords.page.normalHelp],
    ["readOnlyHelp(on)", toolsetWords.page.readOnlyHelp("on")],
    ["readOnlyHelp(off)", toolsetWords.page.readOnlyHelp("off")],
    ["readOnlyHelp(none)", toolsetWords.page.readOnlyHelp("none")],
    ["chatOnlyHelp", toolsetWords.page.chatOnlyHelp],
    ["purePiHelp", toolsetWords.page.purePiHelp],
    ["editHelp", toolsetWords.page.editHelp],
    ["newHelp", toolsetWords.page.newHelp],
  ]) {
    assert.ok(help.length <= 76, `toolsets.${key}: ${help.length} chars (${help})`);
  }
  for (const choice of LEVEL_CHOICES) {
    assert.ok(choice.help.length <= 76, `LEVEL_CHOICES[${choice.level}]: ${choice.help.length} chars (${choice.help})`);
  }

  // Mode choices, shared copy, toolset copy rendered checks.
  for (const choice of LEVEL_CHOICES) checkText(choice.help, `LEVEL_CHOICES[${choice.level}]`);
  const PATH_REASONS = ["outside-directories", "readonly-directory", "protected-config"], facts = { tool: "bash", paths: [], commands: [], network: false };
  for (const uses of [[], ["list"], ["read"], ["write"], ["run"], ["unknown"], ["run", "write"], ["run", "unknown"]]) {
    const says = [...PATH_REASONS.map((reason) => ({ reason, uses })), { reason: "protected-use", uses: [] }];
    for (const category of ["dangerous", "command", "config", "path", "tool"]) checkText(title(category, { facts, says }), `title(${category}, ${uses})`);
    for (const reason of [...PATH_REASONS, "protected-use", "network-command"]) {
      for (const given of [says, says.slice(0, 3), says.slice(1), says.filter((each) => each.reason === reason)]) checkText(why(reason, facts, given), `why(${reason}, ${uses})`);
      checkText(blocked({ kind: "deny", reason, facts, says }, "rule"), `blocked(${reason}, ${uses})`, NO_SECOND_PERSON);
    }
  }
  checkText(sharedWords.page.batch.title, "shared.batch.title");
  checkText(sharedWords.page.batch.noneTicked, "shared.batch.noneTicked");
  for (const limit of ["all", "read-only", "off"]) for (const has of [true, false]) checkText(toolsetWords.page.bashHelp(limit, has), `toolsets.bashHelp(${limit}, ${has})`);
  for (const sandbox of ["on", "off", "none"]) checkText(toolsetWords.page.readOnlyHelp(sandbox), `toolsets.readOnlyHelp(${sandbox})`);
  for (const sandboxed of [true, false]) {
    checkText(toolsetWords.page.networkHelp(sandboxed), `toolsets.networkHelp(${sandboxed})`);
  }
});

test("wording: what is said of a read-only tool set and the sandbox", () => {
  for (const remembers of [true, false]) checkText(sandboxText.sandbox.staysInside(remembers), `sandbox.staysInside(${remembers})`);
});

test("wording: prompt warnings and habit hints only name an Always allow button that is actually offered", () => {
  const environment = (cwd) => ({ cwd, home: "/home/u", realpath: (p) => p, temporary: [] });
  const eventOf = (command) => ({ toolName: "bash", input: { command }, toolCallId: "c1" });
  /** A command the user listed as one that runs outside the sandbox, or with the secrets open where there is none. */
  const verdictOf = (command, closesSecrets, extra = {}) => judgeCall({
    call: { tool: "bash", input: { command } },
    snapshot: { version: 1, rules: { level: "balanced", directories: [{ path: "/work", access: "read-and-change" }], secrets: [".env"], secretExceptions: [], configPaths: [], commands: [], tools: [], ...extra }, entries: [], tools: [], session: {} },
    env: environment("/work"),
    box: { level: "balanced", own: true, mac: closesSecrets, enabled: !closesSecrets, live: !closesSecrets, paused: false, holdsAll: true, closesSecrets, useInPass: false, folders: false, readOnly: false, listed: true, belowClosed: () => false },
    occasion: "call", look: () => false, count: () => 0,
  });
  const context = { cwd: "/work", hasUI: true };
  const place = { project: "/work" };

  // 1. Command with an "always" option: warning and habit quote its exact label.
  for (const closesSecrets of [false, true]) {
    const asked = question({ environment, habit: () => 3 }, eventOf("docker ps"), context, verdictOf("docker ps", closesSecrets), place);
    const always = asked.request.options.find((option) => option.choice === "always");
    assert.ok(always, "always option offered");
    assert.ok(asked.request.warning.includes(`“${always.label}”`), `warning quotes exact label "${always.label}": ${asked.request.warning}`);
    assert.ok(asked.request.habit.includes(`“${always.label}”`), `habit quotes exact label "${always.label}": ${asked.request.habit}`);
    checkText(asked.request.title, `prompt.title(closesSecrets=${closesSecrets})`);
    checkText(asked.request.warning, `prompt.warning(closesSecrets=${closesSecrets})`);
    checkText(asked.request.habit, `prompt.habit(closesSecrets=${closesSecrets})`);
  }

  // 2. Dangerous / once-only / user-ask-rule: no "always" option offered -> warning must not mention "Always allow", habit omitted.
  for (const [label, command, is, extra] of [
    ["dangerous", "sudo docker ps", (decision) => decision.kind === "confirm"],
    ["once-only", "caffeinate docker ps", (decision) => decision.once === true, { commands: [{ prefix: ["docker", "ps"], decision: "deny" }] }],
    ["user-ask-rule", "docker ps", (decision) => decision.reason === "user-ask-rule", { commands: [{ prefix: ["docker", "ps"], decision: "ask" }] }],
  ]) {
    for (const closesSecrets of [false, true]) {
      const verdict = verdictOf(command, closesSecrets, extra);
      assert.ok(is(verdict.decision), `${label}: ${JSON.stringify(verdict.decision)}`);
      const asked = question({ environment, habit: () => 5 }, eventOf(command), context, verdict, place);
      assert.equal(asked.request.options.some((option) => option.choice === "always"), false, label);
      assert.doesNotMatch(asked.request.warning, /Always allow/, `${label} (closesSecrets=${closesSecrets}): ${asked.request.warning}`);
      assert.equal(asked.request.habit, undefined, `${label}: no habit hint without Always allow`);
    }
  }
});

// Text fence over every user-facing copy file: catches regressions in brand-new copy even before a dedicated test wires it in.
test("wording fence: no user-facing copy file introduces banned phrasing", { skip: readsSource }, async () => {
  const files = [
    { path: "extensions/permissions/copy.ts" },
    { path: "extensions/permissions/sandbox-copy.ts" },
    { path: "extensions/permissions/delegate-copy.ts" },
    { path: "extensions/permissions/rules-copy.ts" },
    { path: "extensions/permissions/diagnostics-copy.ts" },
    { path: "extensions/shared/copy.ts" },
    { path: "extensions/notifier/copy.ts" },
    { path: "extensions/copy-shortcut/copy.ts" },
    { path: "extensions/sync/copy.ts" },
    {
      path: "extensions/super-footer/copy.ts",
      // `provider` is the literal name of the Super Footer module that displays the model's provider.
      allow: ["The provider of the model.", "when the provider signs you in", "Provider of the model"],
    },
    {
      path: "extensions/toolsets/copy.ts",
      // User-facing strings (before `toModel:`): Pi is the assistant, never "the model".
      slice: (source) => source.slice(0, source.indexOf("  toModel:")),
      extra: [{ name: 'uses "the model" instead of "Pi" for the assistant', pattern: /\bthe model\b/i }],
    },
    {
      path: "extensions/toolsets/copy.ts",
      // Chat-visible refusal strings inside `toModel:` (excludes system-prompt-only `normal`, `noLimit`, and `section`).
      slice: (source) => source.slice(source.indexOf("  toModel:")),
      exclude: (source) => source
        .replace(/    normal: [^\n]*,/, "")
        .replace(/    noLimit: [^\n]*,/, "")
        .replace(/    section: \([\s\S]*?    \},/, ""),
    },
    {
      path: "extensions/permissions/model-copy.ts",
      // Chat-visible refusal strings and <sandbox_note> (everything before the model-only `investigation:` prompt and
      // the measured `delegate.questions`, which are exempt).
      slice: (source) => source.slice(0, source.indexOf("  investigation:")),
      // `toModel.hidden.note` and `toModel.sandbox` are model-only system prompts, not user-facing copy.
      exclude: (source) => source
        .replace(/    note: "[^"]*",/, "")
        .replace(/  sandbox: \([\s\S]*?\.join\("\\n"\),/, ""),
    },
  ];

  for (const entry of files) {
    const raw = await readFile(new URL(`../../${entry.path}`, import.meta.url), "utf8");
    let scoped = (entry.slice ? entry.slice(raw) : raw).replace(/^\s*import\b[^;\n]*;?\s*$/gm, "");
    if (entry.exclude) scoped = entry.exclude(scoped);
    for (const literal of extractLiterals(scoped)) {
      if (!/[A-Za-z;]/.test(literal)) continue;
      let candidate = literal;
      for (const ok of entry.allow ?? []) candidate = candidate.replaceAll(ok, "");
      checkText(candidate, `${entry.path}`);
      if (entry.extra) checkText(candidate, `${entry.path}`, entry.extra);
    }
  }
  // The notifications of the adapters that the extensions bring are copy too, kept as data: their texts, without the fields they show.
  const adapterTexts = readdirSync("extensions").map((name) => join("extensions", name, "notifier-adapter.json")).filter((file) => existsSync(file)).flatMap((name) =>
    JSON.parse(readFileSync(name, "utf8")).events?.flatMap((event) => ["name", "when", "title", "message"].flatMap((key) => (event[key] ? [[name, event[key]]] : []))) ?? []);
  assert.ok(adapterTexts.some(([, text]) => text.includes("{program}")), "the fence reads the adapters");
  for (const [name, text] of adapterTexts) checkText(text.replace(/\{[^}]*\}/g, "it"), name);
  // Browser page HTML holds no inline UI copy outside <title>.
  const html = await readFile(new URL("../../extensions/super-footer/web/page/index.html", import.meta.url), "utf8");
  const body = html.slice(html.indexOf("<body>"));
  const visibleText = body.replace(/<[^>]+>/g, "").trim();
  assert.equal(visibleText, "", `index.html leaks visible UI text outside copy.ts: ${visibleText}`);
});

test("colors are spelled the American way across code and tests", { skip: readsSource }, () => {
  const codeFiles = ["extensions", "src", "scripts", "test"].flatMap((root) => readdirSync(root, { recursive: true }).map((name) => join(root, String(name))))
    .filter((file) => /\.(ts|js|mjs|css|html|md)$/.test(file) && !file.includes("node_modules") && file !== join("test", "permissions", "wording.test.mjs"));
  const found = codeFiles.flatMap((file) => readFileSync(file, "utf8").split("\n").flatMap((line, at) =>
    // grep's own option, which the permission core must know under both spellings.
    /colour|\bgrey\b/i.test(line.replaceAll("--color --colour", "")) ? [`${file}:${at + 1}: ${line.trim().slice(0, 80)}`] : []));
  assert.deepEqual(found, []);
});

const DOC_BANNED = [
  PI_AS_EXTENSION,
  { name: "Pi sending what the extension sends", pattern: /\bPi sends\b/ },
  { name: "ambiguous modal 'may' (use 'can' or 'possibly')", pattern: /(?<!\b\d{1,2}\s)\bmay\b(?!\s+(?:\d{1,2}\b|20\d\d\b))/i },
  { name: "future/conditional tense (would/will)", pattern: /\b(would|will)\b/i },
  { name: "non-native preposition 'on /<command>' (use 'in /<command>')", pattern: /\bon\s+(?:`?\/(?:permissions|toolset|notifier|super-footer|sync|copy-shortcut))\b/ },
  { name: "non-native trailing ', also ...' (use ', including' or 'even')", pattern: /,\s+also\s+(?:a|an|one|those|the|in|on|of|for|when|where|what|while|across|not|its)\b/i },
  { name: "phrasal verb or idiom (go through / take back / go back / went back / go on / pick up where)", pattern: /\b(?:go(?:ing)? through|takes?\s+(?:[^.!?]{0,30}\s+)?back|go(?:es|ing)? back|went back|go(?:es)? on (?:to|with)|went on (?:to|with)|pick(?:s|ing)? up where)\b/i },
  { name: "tongue-twister: known to only read", pattern: /\bknown to only read\b/i },
  { name: "internal 'sync' acting as questioner", pattern: /\bsync asks\b/ },
  { name: "countable 'a text'", pattern: /\ba text\b(?!\s+(?:box|field|file|color|editor|input|line|message|node|value|span|block|string|label|hint|notice|prompt|row|run|entry|view|search)s?\b)/i },
  { name: "lone sentence-initial adverb (Then / Also, / Next,)", pattern: /(?:^|[.!?]\s+)(?:Then\b|(?:Also|Next),)/ },
  { name: "jargon 'headless' (use 'sessions without a UI' or 'print and JSON mode')", pattern: /\bheadless\b/i },
  { name: "non-native 'email names' (use 'email user names')", pattern: /\bemail names?\b/i },
  { name: "awkward 'let go on'", pattern: /\blet go on\b/i },
  { name: "term drift: 'sandbox mode' (use 'the sandbox')", pattern: /\bsandbox mode\b/i },
  { name: "term drift: 'read only command/set' (use 'read-only')", pattern: /\bread only (?:commands?|tool ?sets?|sets?)\b/i },
  { name: "British spelling (use American English)", pattern: /\b(?:licences?|recognis(?:e[ds]?|ing)|modelled|modelling|behaviours?|neighbours?|neighbouring|cancelling|labelled|colour|grey)\b/i },
  { name: "comma before because", pattern: /, because\b/i },
  { name: "semicolon chain", pattern: /;/ },
  { name: "double punctuation", pattern: /\.\.(?![./])|\.\)\.|!\.|\?\./ },
];

/** Replaces CommonMark inline code spans of any backtick delimiter length (including `` ` ``) with `code`. */
function stripInlineCode(line) {
  return line.replace(/(`+)(?!`)(?:(?!\1).)+?\1(?!`)/g, "code").replace(/&(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][\w-]*);/g, "entity");
}

/** Strips fenced code blocks, inline code spans, HTML entities, and Markdown link targets so prose rules never fire on code or URLs. */
function stripMarkdownCode(markdown) {
  const out = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) { inFence = !inFence; out.push(""); continue; }
    out.push(inFence ? "" : stripInlineCode(line).replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1"));
  }
  return out;
}

/** Extracts prose lines from JSDoc blocks (/** ... *\/), skipping fenced code examples inside JSDoc. */
function extractJsDocProse(source) {
  const out = [];
  const lines = source.split("\n");
  let inBlock = false;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!inBlock) {
      const start = raw.indexOf("/**");
      if (start === -1) continue;
      const end = raw.indexOf("*/", start + 3);
      if (end !== -1) {
        const text = raw.slice(start + 3, end).trim();
        if (text) out.push([i + 1, stripInlineCode(text)]);
      } else {
        inBlock = true;
        inFence = false;
        const text = raw.slice(start + 3).trim();
        if (text) out.push([i + 1, stripInlineCode(text)]);
      }
    } else {
      const end = raw.indexOf("*/");
      const segment = (end === -1 ? raw : raw.slice(0, end)).replace(/^\s*\*\s?/, "").trim();
      if (end !== -1) inBlock = false;
      if (/^```/.test(segment)) { inFence = !inFence; continue; }
      if (!inFence && segment) out.push([i + 1, stripInlineCode(segment)]);
    }
  }
  return out;
}

test("wording fence: published docs follow plain wording, American spelling, and UI label truth", { skip: readsSource }, async () => {
  // Seeded-fault self-test: every doc rule must fail on its defect class, and valid dates/entities/double-backticks must not fool it.
  for (const [sample, expected] of [
    ["Settings may be edited.", /ambiguous modal/],
    ["The command would fail.", /future\/conditional/],
    ["Change settings on /permissions.", /on \/<command>/],
    ["Syncs all items, also a hidden one.", /trailing ', also/],
    ["Says changed, also where it only reads.", /trailing ', also/],
    ["Undo takes back the last change.", /phrasal verb/],
    ["Pages open and go back faster.", /phrasal verb/],
    ["The flow goes on to the next step.", /phrasal verb/],
    ["Continue to pick up where you left off.", /phrasal verb/],
    ["Pi sends the session after each turn.", /Pi sending/],
    ["Only commands known to only read run.", /tongue-twister/],
    ["When files disappear, the sync asks first.", /sync' acting/],
    ["A text or a command of your own.", /countable 'a text'/],
    ["Calls with a text cut: 2.", /countable 'a text'/],
    ["Run install. Then run reload.", /lone sentence-initial adverb/],
    ["Saved locally. Also, another computer can write there.", /lone sentence-initial adverb/],
    ["Choose a file. Next, pick a name.", /lone sentence-initial adverb/],
    ["Does not run in headless mode.", /headless/],
    ["Passwords and email names are replaced.", /email names/],
    ["One dragged from the library and let go on it again changes nothing.", /let go on/],
    ["Turn on the sandbox mode first.", /sandbox mode/],
    ["In a Read only set, commands fail.", /read only command\/set/],
    ["read only tool sets cannot write.", /read only command\/set/],
    ["Each palette keeps its licence.", /British spelling/],
    ["It stopped, because of an error.", /comma before because/],
    ["First clause; second clause.", /semicolon chain/],
    ["Done (see note.).", /double punctuation/],
    ["Press `` ` `` and settings may drift.", /ambiguous modal/],
    ["Each has a near neighbour.", /British spelling/],
    ...["Pi saves details of decisions.", "Pi then saves them.", "Pi compares times.", "While Pi cannot read whether they are on, nothing is saved.", "It continues when Pi can read this again.", "Pi can neither save this nor remove it.", "Pi tries again after 30 seconds."].map((said) => [said, /Pi acting as the extension/]),
  ]) {
    const [cleaned] = stripMarkdownCode(sample);
    assert.ok(DOC_BANNED.some((rule) => rule.pattern.test(cleaned) && expected.test(rule.name)), `seeded fault missed: ${sample}`);
  }
  for (const allowed of ["Released on 15 May 2026.", "Updated in May 2026.", "Use A &amp; B.", "Pi cannot read files there.", "Pi can read this folder.", "A key that Pi keeps for itself.", "Pi saves its sessions there.", "Pi asks you.", "normal, read only, chat only."]) {
    const [cleaned] = stripMarkdownCode(allowed);
    assert.equal(DOC_BANNED.some((rule) => rule.pattern.test(cleaned)), false, `false positive on: ${allowed}`);
  }

  // Every document that is published, so that a new one is read here without being listed. The ones at the root of the
  // published copy are in `public/` where that copy is made from; beside them, the README there is read too.
  const inFolder = (folder) => readdirSync(folder).filter((name) => name.endsWith(".md")).map((name) => join(folder, name));
  const docs = [...new Set([...publishedFiles(".").filter((file) => file.endsWith(".md")), ...(existsSync("public") ? [...inFolder("public"), "README.md"] : inFolder("."))])].sort();
  for (const file of ["README.md", "THIRD_PARTY_NOTICES.md", "docs/permissions/limits.md", "extensions/sync/README.md", "extensions/notifier/skills/notifier/SKILL.md", "test/permissions/corpus/README.md"]) assert.ok(docs.includes(file), `${file} is read`);

  const violations = [];
  for (const file of docs) {
    const lines = stripMarkdownCode(readFileSync(file, "utf8"));
    lines.forEach((line, index) => {
      for (const rule of DOC_BANNED) {
        if (rule.pattern.test(line)) violations.push(`${file}:${index + 1} [${rule.name}]: ${line.trim().slice(0, 100)}`);
      }
    });
  }
  // Rendered labels of every README diagram follow the same wording standard as the docs beside them.
  const diagramLines = (html) => html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<svg[\s\S]*?<\/svg>/g, " ")
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/g, "code")
    .replace(/<\/?(?:b|strong|em|i)\b[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .split("\n")
    .map((line) => stripInlineCode(line.trim()))
    .filter(Boolean);
  assert.deepEqual(diagramLines("<p><b>Always allow</b> &amp; save</p>"), ["Always allow entity save"]);
  const extraDiagrams = existsSync("scripts/private-diagrams.mjs") ? (await import("../../scripts/private-diagrams.mjs")).DIAGRAMS : {};
  for (const [name, { draw }] of Object.entries({ ...DIAGRAMS, ...extraDiagrams })) {
    for (const piece of diagramLines(draw())) {
      for (const rule of DOC_BANNED) {
        if (rule.pattern.test(piece)) violations.push(`diagram:${name} [${rule.name}]: ${piece.slice(0, 100)}`);
      }
    }
  }
  assert.deepEqual(violations, []);

  // Truth-to-UI check: bold table labels in settings pages and extension guides must match actual copy literals (not comments).
  const literalsOf = (...paths) => paths
    .flatMap((p) => extractLiterals(readFileSync(p, "utf8")))
    .map((literal) => literal.toLowerCase());
  const labelChecks = [
    ["docs/permissions/settings-page.md", literalsOf("extensions/permissions/copy.ts", "extensions/permissions/sandbox-copy.ts", "extensions/permissions/delegate-copy.ts", "extensions/permissions/rules-copy.ts", "extensions/permissions/diagnostics-copy.ts")],
    ["docs/super-footer/settings-page.md", literalsOf("extensions/super-footer/copy.ts")],
    ["extensions/permissions/README.md", literalsOf("extensions/permissions/copy.ts", "extensions/permissions/sandbox-copy.ts", "extensions/permissions/delegate-copy.ts", "extensions/permissions/rules-copy.ts", "extensions/permissions/diagnostics-copy.ts")],
    ["extensions/toolsets/README.md", literalsOf("extensions/toolsets/copy.ts", "src/toolsets/model.ts")],
    ["extensions/super-footer/README.md", literalsOf("extensions/super-footer/copy.ts")],
    ["extensions/notifier/README.md", literalsOf("extensions/notifier/copy.ts")],
    ["extensions/sync/README.md", literalsOf("extensions/sync/copy.ts")],
  ];
  const labelDrift = [];
  for (const [doc, literals] of labelChecks) {
    if (!existsSync(doc)) continue;
    let checked = 0;
    readFileSync(doc, "utf8").split("\n").forEach((line, index) => {
      if (!line.startsWith("|")) return;
      const cell = line.split("|")[1]?.trim() ?? "";
      // Match single-label cells (`**Label**`) and comma-separated multi-label cells (`**A**, **B**`).
      if (!/^\*\*[^*]+\*\*(?:,\s*\*\*[^*]+\*\*)*$/.test(cell)) return;
      for (const [, raw] of cell.matchAll(/\*\*([^*]+)\*\*/g)) {
        checked++;
        const label = raw.trim().toLowerCase();
        if (!literals.some((literal) => literal === label || literal.startsWith(`${label} `) || literal.startsWith(`${label}:`) || literal.startsWith(`${label}…`))) {
          labelDrift.push(`${doc}:${index + 1}: documented label "${raw.trim()}" not found in copy literals`);
        }
      }
    });
    assert.ok(checked > 0, `${doc} must match at least one UI label row`);
  }
  assert.deepEqual(labelDrift, []);
});

test("wording fence: public protocol and shared capability doc comments follow plain wording", { skip: readsSource }, () => {
  // Seeded-fault self-test: extractJsDocProse checks JSDoc prose while skipping fenced code blocks inside JSDoc.
  const sampleDoc = "/**\n * Extensions may copy this.\n * ```ts\n * const x = 1; // ignored\n * ```\n */\nexport const v = 1;\n";
  const sampleLines = extractJsDocProse(sampleDoc);
  assert.equal(sampleLines.length, 1);
  assert.ok(DOC_BANNED.some((rule) => rule.pattern.test(sampleLines[0][1])));

  const apiFiles = [
    "extensions/notifier/protocol.ts",
    "extensions/super-footer/protocol.ts",
    "extensions/sync/protocol.ts",
    "extensions/shared/capabilities.ts",
  ];
  const violations = [];
  for (const file of apiFiles) {
    for (const [lineNo, prose] of extractJsDocProse(readFileSync(file, "utf8"))) {
      for (const rule of DOC_BANNED) {
        if (rule.pattern.test(prose)) violations.push(`${file}:${lineNo} [${rule.name}]: ${prose.slice(0, 100)}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});
