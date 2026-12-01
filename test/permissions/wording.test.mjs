// Systematic wording invariants and text fence for the permission extension and tool sets. Covers three layers:
// 1. Dynamic exhaustiveness over every Reason, FLAGGED concern and chat-visible refusal (no manual arrays to go stale).
// 2. Edge-value rendering and behavioral truth (0/1/many, external errors ending in '.', prompt warnings matching the
//    buttons actually shown).
// 3. A text fence over every user-facing copy file so a new string added later cannot reintroduce banned forms.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { ANSWERED, WHY, options, text, title, why } from "../../extensions/permissions/copy.ts";
import { FOUND, NO_ANSWER, delegateText } from "../../extensions/permissions/delegate-copy.ts";
import { BECAUSE, FLAGGED, blocked, refusedByDelegate, toModel } from "../../extensions/permissions/model-copy.ts";
import { question } from "../../extensions/permissions/question.ts";
import { LEVEL_CHOICES, rulesText } from "../../extensions/permissions/rules-copy.ts";
import { sandboxText } from "../../extensions/permissions/sandbox-copy.ts";
import { words as copyShortcutWords } from "../../extensions/copy-shortcut/copy.ts";
import { words as notifierWords } from "../../extensions/pi-notifier/copy.ts";
import { renderTemplate } from "../../extensions/pi-notifier/template-config.ts";
import { words as sharedWords } from "../../extensions/shared/copy.ts";
import { words as footerWords } from "../../extensions/super-footer/copy.ts";
import { words as toolsetWords } from "../../extensions/toolsets/copy.ts";
import { ours } from "../../src/permissions/system-error.ts";
import { readsSource } from "../support/mutation.mjs";

const BANNED = [
  { name: "may (use can or possibly)", pattern: /\bmay\b/i },
  { name: "future/conditional tense (would/will)", pattern: /\b(would|will)\b/i },
  { name: "names the permission extension", pattern: /\bthe permission extension\b/i },
  { name: "coined phrase: files of passwords", pattern: /\bfiles of passwords\b/i },
  { name: "coined phrase: closed to / kept closed / passwords and keys open", pattern: /\b(closed to|kept closed|passwords and keys open|nothing closed|were closed)\b/i },
  { name: "coined phrase: needs your OK", pattern: /\bneeds your ok\b/i },
  { name: "garden-path participle: read before apply", pattern: /\bread before apply\b/i },
  { name: "non-native: settings from before / to any place / can be written / needs more than", pattern: /\b(settings from before|to any place|can be written|needs more than \d)\b/i },
  { name: "non-native: can show here / from high up / cost an hour / tokens a second / countable 'a text'", pattern: /\b(can show here|from high up|cost an hour|tokens a second|a text(?=[,.]|\s+or\b))\b/i },
  { name: "phrasal verb (written over / go back to / come back / go to Tools / sends data out / let in / keep out / go through / came in / is set up)", pattern: /\b(written over|go back to|come back|go to Tools|sends data out|let in|keep out|go through|came in|is set up)\b/i },
  { name: "non-native: from nothing / each time keeps / lines of settings / shortened form", pattern: /\b(from nothing|each time keeps|lines of settings|shortened form)\b/i },
  { name: "tongue-twister: known to only read", pattern: /\bknown to only read\b/i },
  { name: "stale reference to deleted Layout page", pattern: /\bLayout page\b/i },
  { name: "banned synonym (always ask / refuse / approval / stop allowing / never allow / ask first / never run)", pattern: /\b(always ask|refuse[ds]?|needs your approval|stop allowing|never allow|ask first|never run)\b/i },
  { name: "Pi acting as the extension", pattern: /\bPi (allowed|blocked|decided|saved|sends|keeps|replaces|removed|closed|could not (save|read|write|copy|import|close))\b|\bHow should Pi notify\b/ },
  { name: "internal extension leak", pattern: /\b(an extension use it|pi-notifier is)\b/i },
  { name: "inconsistent folder name (your folders / the user's folders)", pattern: /\b(your folders|the user's folders)\b/i },
  { name: "bare 'your settings' (use 'permission settings')", pattern: /\byour settings\b/i },
  { name: "technical jargon (consent / configured / hostname / exempt / provider)", pattern: /\b(consent|configured|hostname|exempt)\b|(?<!cloud )\bproviders?\b/i },
  { name: "inconsistent no-UI wording (Pi cannot ask / cannot ask the user / The user cannot be asked)", pattern: /\b(Pi cannot ask|cannot ask the user|The user cannot be asked)\b/i },
  { name: "comma before because", pattern: /, because\b/i },
  { name: "semicolon chain", pattern: /;/ },
  { name: "double punctuation", pattern: /\.\.(?!\.)|\.\)\.|!\.|\?\./ },
];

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
  const whyReasons = Object.keys(WHY).sort();
  const becauseReasons = Object.keys(BECAUSE).sort();
  assert.deepEqual(whyReasons, becauseReasons);

  for (const reason of whyReasons) {
    checkText(WHY[reason], `WHY[${reason}]`);
    checkText(why(reason), `why(${reason})`);
    const noSecondPerson = [{ name: "second person in model/chat reason", pattern: /\byou\b/i }];
    checkText(BECAUSE[reason].replaceAll("You Shall Pass", ""), `BECAUSE[${reason}]`, noSecondPerson);

    const decision = { kind: "deny", reason, facts: { tool: "bash", paths: [{ resolved: "/work/secret/.env", zone: "outside", access: "read" }], commands: [], network: false } };
    for (const how of ["denied", "cancelled", "stopped", "no-ui", "strict", "rule"]) {
      const line = blocked(decision, how);
      checkText(line.replaceAll("You Shall Pass", ""), `blocked(${reason}, ${how})`, noSecondPerson);
    }
  }

  // Extra branches of blocked() (refusedBelow, searchGlob).
  checkText(blocked({ kind: "deny", reason: "user-deny-rule", facts: { tool: "find", paths: [], commands: [], network: false, refusedBelow: "/work/private" } }, "rule"), "blocked(refusedBelow)");
  checkText(blocked({ kind: "deny", reason: "user-deny-rule", facts: { tool: "grep", paths: [{ resolved: "/work/private/a.txt", zone: "outside", access: "read" }], commands: [], network: false, searchGlob: true } }, "rule"), "blocked(searchGlob deny)");
  checkText(blocked({ kind: "deny", reason: "secret-path", facts: { tool: "grep", paths: [{ resolved: "/work/.env", zone: "outside", access: "read" }], commands: [], network: false, searchGlob: true } }, "rule"), "blocked(searchGlob secret)");

  const flaggedKeys = Object.keys(FLAGGED).sort();
  assert.ok(flaggedKeys.length > 0);
  assert.deepEqual(Object.keys(FOUND).sort(), flaggedKeys, "FOUND and FLAGGED cover the exact same delegate questions");
  assert.deepEqual(Object.keys(toModel.delegate.questions).sort(), flaggedKeys, "delegate.questions and FLAGGED stay in 1:1 parity");
  for (const key of flaggedKeys) checkText(FOUND[key], `FOUND[${key}]`);
  for (const [key, value] of Object.entries(NO_ANSWER)) checkText(value, `NO_ANSWER[${key}]`);
  for (const canAsk of [true, false]) {
    const decision = { kind: "deny", reason: "no-command-rule", facts: { tool: "bash", paths: [], commands: [], network: false } };
    checkText(refusedByDelegate(decision, flaggedKeys, "call-1", canAsk), `refusedByDelegate(canAsk=${canAsk})`);
  }

  // Audit-log reasons (all WHY reasons + sandbox-site + tool-set:*) and every logged user answer.
  for (const reason of [...whyReasons, "sandbox-site", "tool-set:read-only", "tool-set:"]) {
    const rendered = text.page.log.why(reason);
    assert.notEqual(rendered, reason, `log.why must translate ${reason}`);
    checkText(rendered, `log.why(${reason})`);
  }
  assert.match(text.page.log.line({ time: "2026-11-20T12:00:00Z", outcome: "deny", by: "default", reason: "tool-set:read-only", summary: "write" }, Date.parse("2026-11-20T13:00:00Z")), /\btool set\b/);
  assert.match(text.page.log.headline({ time: "2026-11-20T12:00:00Z", outcome: "deny", by: "default", reason: "tool-set:read-only", summary: "write" }, Date.parse("2026-11-20T13:00:00Z")), /the tool set blocked it/);
  for (const answer of ["once", "session", "always", "scripts", "look", "assignable", "approved", "deny", "deny-stop", "no", "cancel"]) {
    assert.ok(Object.hasOwn(ANSWERED, answer), `ANSWERED covers logged user answer "${answer}"`);
    const headline = text.page.log.headline({ time: "2026-11-20T12:00:00Z", outcome: "allow", by: "user", answer, summary: "ls" }, Date.parse("2026-11-20T13:00:00Z"));
    assert.doesNotMatch(headline, /you answered$/, `answer "${answer}" should not fall back to generic text`);
    checkText(headline, `log.headline(answer=${answer})`);
  }

  // Other chat-visible refusal and sandbox-note strings in model-copy.ts.
  for (const [label, value] of [
    ["toModel.unopenable", toModel.unopenable],
    ["toModel.hidden.gone", toModel.hidden.gone],
    ["toModel.hidden.path", toModel.hidden.path],
    ["toModel.hidden.unsafe", toModel.hidden.unsafe],
    ["toModel.approval.settled", toModel.approval.settled],
    ["toModel.approval.unknown", toModel.approval.unknown],
    ["toModel.approval.noScreen", toModel.approval.noScreen],
    ["toModel.approval.refused(no period)", toModel.approval.refused("Wait for review")],
    ["toModel.approval.refused(period)", toModel.approval.refused("Wait for review.")],
    ["toModel.approval.refused(empty)", toModel.approval.refused("   ")],
    ["toModel.secretsClosed", toModel.secretsClosed],
    ["toModel.refusedStopped", toModel.refusedStopped],
    ["toModel.secretsStopped", toModel.secretsStopped],
  ]) {
    checkText(value, label);
  }
  assert.match(toModel.approval.refused("Wait for review"), /Their reason: Wait for review\. Do not try/);
  assert.doesNotMatch(toModel.approval.refused("   "), /Their reason:/);
});

test("wording: parameterized copy functions render whole sentences across edge values (0, 1, many, punctuation)", () => {
  // onlyMac (standalone toast) vs onlyMacReason (Told fragment): never produces `(Sentence.).`.
  assert.equal(sandboxText.sandbox.onlyMac, "For now, the sandbox works only on macOS.");
  assert.equal("broken" in sandboxText.sandbox, false, "dead sandbox.broken copy stays deleted");
  for (const reason of [sandboxText.sandbox.gone, sandboxText.sandbox.notStarted, sandboxText.sandbox.onlyMacReason, ours("Rate limit exceeded.")]) {
    checkText(sandboxText.sandbox.notRun(reason), `sandbox.notRun(${reason})`);
    checkText(text.status.sandboxOff(reason), `status.sandboxOff(${reason})`);
    checkText(text.page.rows.sandboxChanged(true, true, reason), `rows.sandboxChanged(${reason})`);
    checkText(delegateText.investigation.failed("frob", reason), `investigation.failed(${reason})`);
    checkText(delegateText.investigation.failedHere("frob", reason), `investigation.failedHere(${reason})`);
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

  // log.remembered: plain subject capitalized, backticked command intact, no colon chain.
  assert.equal(text.page.log.remembered({ kind: "tool", tool: "search" }, false), "Saved. The tool search is allowed without asking.");
  assert.equal(text.page.log.remembered({ kind: "command", prefix: ["npm", "test"] }, true), "Saved. `npm test` is allowed without asking in this project.");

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

  // Edge values for shared, permissions, delegate, rules, toolsets, super-footer, pi-notifier, copy-shortcut.
  assert.equal(sharedWords.page.batch.withTitle(1), "Choose what to do with the selected item");
  assert.equal(sharedWords.page.batch.withTitle(3), "Choose what to do with the selected items (3)");
  assert.equal(sharedWords.prompt.covers([]), "This covers:");
  assert.equal(sharedWords.prompt.covers(["A"]), "“A” covers:");
  assert.equal(sharedWords.prompt.covers(["A", "B"]), "“A” and “B” cover:");
  assert.equal(sharedWords.prompt.covers(["A", "B", "C"]), "“A”, “B” and “C” cover:");

  const varOption = options("command", undefined, [], [], [], false, ["A", "B", "C"]).find((o) => o.choice === "assignable");
  assert.equal(varOption.label, "Allow, and let commands start with A, B and C");
  assert.match(text.page.batch.changeTitle(["a"]), /^Change 1 selected item to:\n\na$/);
  assert.match(text.page.batch.changeTitle(["b", "a"]), /^Change 2 selected items to:\n\na, b$/);

  assert.equal(delegateText.delegate.thinking("", "ls"), "Approve for me is deciding about ls");
  assert.equal(delegateText.delegate.thinking("m", "ls"), "Approve for me is asking m about ls");
  const threeFound = delegateText.delegate.found(["relevant", "no_egress", "no_loss"]);
  assert.equal((threeFound.match(/, and /g) ?? []).length, 1, threeFound);
  const threeRefused = refusedByDelegate({ kind: "deny", reason: "no-command-rule", facts: { tool: "bash", paths: [], commands: [], network: false } }, ["relevant", "no_egress", "no_loss"], "c1", true);
  assert.equal((threeRefused.match(/, and /g) ?? []).length, 1, threeRefused);
  assert.match(delegateText.investigation.consent(["t"], ["/a", "/b", "/c"], "m", "low"), /from \/a, \/b and \/c\./);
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
  assert.match(footerWords.check.otherFooters(["a"]), /^Another footer extension is installed: a\./);
  assert.match(footerWords.check.otherFooters(["a", "b"]), /^Other footer extensions are installed: a, b\./);
  assert.equal(footerWords.check.drawFailed("boom."), "The last frame failed, so the footer shows one plain line (boom).");
  assert.equal(footerWords.check.drawFailed(""), "The last frame failed, so the footer shows one plain line.");
  assert.equal(footerWords.notices.newSegments(["a.b"]), "Super Footer now shows an item from another extension: a.b.");
  assert.equal(footerWords.notices.newSegments(["a.b", "c.d"]), "Super Footer now shows items from other extensions: a.b, c.d.");
  assert.match(footerWords.notices.unknownSettings("f", ["a"]), /does not know this setting in f: a\./);
  assert.match(footerWords.notices.unknownSettings("f", ["a", "b"]), /does not know these settings in f: a, b\./);
  assert.match(footerWords.notices.otherFooter(["a"]), /^Another footer extension is installed: a\./);
  assert.match(footerWords.notices.otherFooter(["a", "b"]), /^Other footer extensions are installed: a, b\./);
  assert.equal(footerWords.settings.stateEffects("activity", ["a", "b", "c"]), "effects of activity must give a, b or c as true or false");
  assert.equal(footerWords.settings.inPresetStart("custom", "bad"), "in presets.custom.start, bad");

  // pi-notifier default titles: no dangling separator when prompt/toolName is empty; populated values join cleanly.
  for (const [event, template] of Object.entries(notifierWords.defaultTitles)) {
    const emptyTitle = renderTemplate(template, { event, prompt: "", toolName: "" }, template);
    assert.doesNotMatch(emptyTitle, /[-·]\s*$/, `${event} empty title: "${emptyTitle}"`);
    const filledTitle = renderTemplate(template, { event, prompt: "fix tests", toolName: "bash" }, template);
    assert.ok(filledTitle.includes(event === "permission" ? "bash" : "fix tests"), `${event} filled title: "${filledTitle}"`);
    const eventTitle = notifierWords.eventTitle(event);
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
    ...Object.entries(notifierWords.events).map(([event, entry]) => [`events.${event}`, entry.help]),
  ]) {
    assert.ok(help.length <= 76, `pi-notifier.${key}: ${help.length} chars (${help})`);
  }

  // Mode choices, shared copy, toolset copy rendered checks.
  for (const choice of LEVEL_CHOICES) checkText(choice.help, `LEVEL_CHOICES[${choice.level}]`);
  checkText(title("path", "bash"), "title(path, bash)");
  checkText(sharedWords.page.batch.title, "shared.batch.title");
  checkText(sharedWords.page.batch.noneTicked, "shared.batch.noneTicked");
  for (const limit of ["all", "read-only", "off"]) checkText(toolsetWords.page.bashHelp(limit), `toolsets.bashHelp(${limit})`);
  for (const sandboxed of [true, false]) {
    checkText(toolsetWords.page.readOnlyHelp(sandboxed), `toolsets.readOnlyHelp(${sandboxed})`);
    checkText(toolsetWords.page.networkHelp(sandboxed), `toolsets.networkHelp(${sandboxed})`);
  }
});

test("wording: prompt warnings and habit hints only name an Always allow button that is actually offered", () => {
  const baseDeps = {
    environment: (cwd) => ({ cwd, home: "/home/u", realpath: (p) => p, temporary: [] }),
    outside: () => true,
  };
  const event = { toolName: "bash", input: { command: "docker ps" }, toolCallId: "c1" };
  const context = { cwd: "/work", hasUI: true };
  const place = { project: "/work" };

  // 1. Command with an "always" option: warning and habit quote its exact label.
  for (const closesSecrets of [false, true]) {
    const judged = {
      decision: { kind: "ask", reason: "no-command-rule", delegable: false, facts: { tool: "bash", paths: [], commands: [], network: false }, suggestion: { kind: "command", prefix: ["docker", "ps"] } },
      level: "balanced",
    };
    const asked = question({ ...baseDeps, closesSecrets: () => closesSecrets, habit: () => 3 }, event, context, judged, place);
    const always = asked.request.options.find((option) => option.choice === "always");
    assert.ok(always, "always option offered");
    assert.ok(asked.request.warning.includes(`“${always.label}”`), `warning quotes exact label "${always.label}": ${asked.request.warning}`);
    assert.ok(asked.request.habit.includes(`“${always.label}”`), `habit quotes exact label "${always.label}": ${asked.request.habit}`);
    checkText(asked.request.title, `prompt.title(closesSecrets=${closesSecrets})`);
    checkText(asked.request.warning, `prompt.warning(closesSecrets=${closesSecrets})`);
    checkText(asked.request.habit, `prompt.habit(closesSecrets=${closesSecrets})`);
  }

  // 2. Dangerous / once-only / user-ask-rule: no "always" option offered -> warning must not mention "Always allow", habit omitted.
  for (const [label, decision] of [
    ["dangerous", { kind: "confirm", reason: "dangerous-command", delegable: false, facts: { tool: "bash", paths: [], commands: [], network: false } }],
    ["once-only", { kind: "ask", reason: "no-command-rule", once: true, delegable: false, facts: { tool: "bash", paths: [], commands: [], network: false }, suggestion: { kind: "command", prefix: ["docker", "ps"] } }],
    ["user-ask-rule", { kind: "ask", reason: "user-ask-rule", delegable: false, facts: { tool: "bash", paths: [], commands: [], network: false }, suggestion: { kind: "command", prefix: ["docker", "ps"] } }],
  ]) {
    for (const closesSecrets of [false, true]) {
      const asked = question({ ...baseDeps, closesSecrets: () => closesSecrets, habit: () => 5 }, event, context, { decision, level: "balanced" }, place);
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
    { path: "extensions/shared/copy.ts" },
    { path: "extensions/pi-notifier/copy.ts" },
    { path: "extensions/copy-shortcut/copy.ts" },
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
      if (!/[A-Za-z]/.test(literal)) continue;
      let candidate = literal;
      for (const ok of entry.allow ?? []) candidate = candidate.replaceAll(ok, "");
      checkText(candidate, `${entry.path}`);
      if (entry.extra) checkText(candidate, `${entry.path}`, entry.extra);
    }
  }
  // Browser page HTML holds no inline UI copy outside <title>.
  const html = await readFile(new URL("../../extensions/super-footer/web/page/index.html", import.meta.url), "utf8");
  const body = html.slice(html.indexOf("<body>"));
  const visibleText = body.replace(/<[^>]+>/g, "").trim();
  assert.equal(visibleText, "", `index.html leaks visible UI text outside copy.ts: ${visibleText}`);
});

test("colors are spelled the American way, in words, names and settings alike", { skip: readsSource }, () => {
  const files = ["extensions", "src", "scripts", "test"].flatMap((root) => readdirSync(root, { recursive: true }).map((name) => join(root, String(name))))
    .filter((file) => /\.(ts|js|mjs|css|html|md)$/.test(file) && !file.includes("node_modules") && file !== join("test", "permissions", "wording.test.mjs"));
  const found = files.flatMap((file) => readFileSync(file, "utf8").split("\n").flatMap((line, at) =>
    // grep's own option, which the permission core must know under both spellings.
    /colour|\bgrey\b/i.test(line.replaceAll("--color --colour", "")) ? [`${file}:${at + 1}: ${line.trim().slice(0, 80)}`] : []));
  assert.deepEqual(found, []);
});
