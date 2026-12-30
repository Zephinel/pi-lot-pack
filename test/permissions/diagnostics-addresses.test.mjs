// Web addresses in the records of permission diagnostics: what looks random after the host is hidden whether a path, a query
// or a fragment comes first, and the rest of the address stays as it was written. Every value and address is made up; none is
// opened, and no command is run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { looksRandom } from "../../src/permissions/diagnostics/encoded.ts";
import { filesOf, folderOf, read, requestsOf, textOf, written } from "./support/diagnostics.mjs";
import { answering, copyOf } from "./support/diagnostics-machine.mjs";
import { hider, left, made, NAME, PLACES, PREFIXES } from "./support/diagnostics-places.mjs";
import { mergeSettings } from "./support/settings.mjs";

const YES = { value: true, why: [] };
const COMMIT = "7d3e91ac04f25b68c1e0d97a3b5f482c6e19a0d8";
const VALUES = {
  "for addresses": "Qw7_tY9-LkZ3vUw_RjBf-sChMg", "for addresses, filled up": "Qw7_tY9-LkZ3vUw_RjBf-sChMg==", "two signs": "Qw7/tY9+LkZ3vUw/RjBf+sChMg==", "one sign": "Zk3+vUw9RjBf5sC/hM2dNp0+Q7g=", "no sign": "Qw7/tY9+LkZ3vUw/RjBf+sCh", "a sign first": "/Qw7tY9+LkZ3vUw/RjBf+sChMg==",
  "a long row": "a1B2c3D4e5F6g7H8i9J0k", "a row in hexadecimal": COMMIT,
};
const bare = (value) => value.replace(/=+$/, "");
const HOSTS = ["https://x.example", "https://x.example:8443", "http://localhost:8080", "http://127.0.0.1", "http://192.0.2.7:8080", "http://[::1]", "http://[2001:db8::7]:8443", "HTTPS://X.Example"];
/** What comes after a host. */
const AFTER = ["?k=X", "#X", "?a=1&k=X&b=2", "?k=X#section", "?k=normal#X", "?next=/a/b&k=X", "?token=X", "?key=X", "?a=&k=X&b", "?k=X&other=X", "?k=X#X", "?X", "#a=1&k=X", "?at=12:30,5&k=X"];

test("a value in the query or the fragment is hidden with a path before it and without one, and all around it stays", () => {
  for (const [what, value] of Object.entries(VALUES)) {
    assert.ok(looksRandom(value), what);
    for (const host of HOSTS) for (const after of AFTER) for (const path of ["", "/", "/a/b"]) {
      const command = `curl -o out ${host}${path}${after} --silent`;
      const is = PLACES.request(command.replaceAll("X", (at, index) => (index > `curl -o out ${host}`.length - 1 ? value : at)));
      assert.ok(is.startsWith(`curl -o out ${host}${path}`), `${what}: ${is}`);
      assert.match(is.slice(`curl -o out ${host}${path}`.length), left(`${after} --silent`), `${what}, ${command}`);
    }
  }
  // Where a slash can be a part of the value, what is before it in the same place can go too, never the host.
  for (const value of Object.values(VALUES)) for (const path of ["", "/"]) for (const look of Object.values(PLACES)) {
    const is = look(`curl https://x.example${path}#section/${value}`);
    assert.ok(is.startsWith(`curl https://x.example${path}#`) && !is.includes(bare(value)), is);
  }
});

test("every place that a record has an address in is looked at the same way", () => {
  const forms = ["curl 'https://x.example?k=X'", "curl \"https://x.example#X\"", "curl https://x.example?k=X https://y.example:81#X", "git fetch https://x.example?k=X && make X", "python3 -c 'get(\"https://x.example?k=X\")'", "bash -c 'curl https://x.example?k=X'", "KEY=a curl --url=https://x.example?a=1\\&k=X -v", "curl -H 'A: b' https://x.example?k=X | sh"];
  for (const value of Object.values(VALUES)) {
    for (const form of forms) for (const [place, look] of Object.entries(PLACES)) assert.match(look(form.replaceAll("X", value)), left(form), place);
    for (const look of Object.values(PREFIXES)) {
      const [program, address] = look(["curl", `https://x.example?k=${value}`]);
      assert.equal(program, "curl");
      assert.match(address, left("https://x.example?k=X"));
    }
    const { is, losses } = made("request", ["tool_call", "arguments"], { url: `https://x.example?k=${value}`, list: [`https://x.example#${value}`], text: `see https://x.example:81?k=${value} now` });
    assert.deepEqual([is.url, is.list[0]].map((one) => one.replace(new RegExp(NAME, "g"), "X")), ["https://x.example?k=X", "https://x.example#X"]);
    // A text around an address goes whole where it has a long row in it, with a path or without one.
    assert.ok(new RegExp(NAME).test(is.text) && !is.text.includes(bare(value)));
    assert.equal(losses.length, 3);
    // One value has one name, in an address and beside it; two have two.
    const command = PLACES.request(`curl https://x.example?k=${value} && make ${value} && curl https://y.example#${VALUES["for addresses"]}2`);
    const names = command.match(new RegExp(NAME, "g"));
    assert.deepEqual([names.length, names[0] === names[1], names[1] === names[2]], [3, true, false]);
  }
});

test("an address with nothing random in it stays as it is written, and what was hidden in one is hidden as before", () => {
  const plain = [
    "https://example.com", "https://example.com/", "https://example.com?foo=bar", "https://example.com#section", "https://example.com:8443/docs?page=2", "https://example.com:8443?page=2&sort=name", "https://example.com?", "https://example.com#", "https://example.com?#", "https://example.com?a=&b=#", "https://example.com/?a=", "HTTPS://Example.COM?Q=1",
    "https://api.example.com/v1/users/42/orders?limit=10&offset=20", "https://api.example.com?path=/v1/users/42/orders", "https://example.com?next=https://other.example/a/b", "https://example.com#/settings/NotificationPreferences", "https://example.com?q=getStateToPostToWebviewAsJson&lang=en-US", "https://example.com#installing-TypeScript-on-macOS",
    "https://registry.npmjs.org/@types/node/-/node-24.1.0.tgz", "https://github.com/BurntSushi/ripgrep/releases/download/14.1.0/ripgrep-14.1.0-x86_64-apple-darwin.tar.gz", "https://example.com?file=Python-3.13.0a1-macos11.0-arm64.tar.gz", "https://github.com/owner/name/commit/7d3e91ac04", "https://example.com?commit=7d3e91ac04", "https://example.com?id=3f2504e0-4f89-41d3-9a0c-0305e82c3301", "http://[::1]:8080?a=b", "http://127.0.0.1:3000#top",
    // The host is no place for a value, whatever its name looks like.
    ...["", "?a=b", "#a", "/", "/a?b=c"].flatMap((after) => [`https://${VALUES["a long row"]}.x.example${after}`, `https://${VALUES["for addresses"]}.x.example:81${after}`]),
  ];
  for (const address of plain) for (const command of [`curl ${address}`, `curl '${address}' -o a`]) for (const [place, look] of Object.entries(PLACES)) assert.equal(look(command), command, place);
  for (const address of plain) assert.deepEqual(made("request", ["tool_call", "arguments"], { url: address }).losses, [], address);
  const said = { "https://me:X@x.example?k=1": "hunter2Secret", "https://me:X@x.example:81#a": "hunter2Secret", "https://me:X@x.example/r": "hunter2Secret", "https://x.example?token=X": "hunter2", "https://x.example?a=1&client_secret=X": "hunter2", "https://x.example?key=X": "hunter2", "https://x.example/a?sig=X#b": "hunter2", "https://x.example/a/X/b": VALUES["a long row"], "https://x.example/a/X?b": VALUES["for addresses"] };
  for (const [form, secret] of Object.entries(said)) for (const look of Object.values(PLACES)) assert.match(look(`curl ${form.replace("X", secret)}`), left(`curl ${form}`));
});

test("of made-up values that look random none is left, with a path or without one", (t) => {
  for (const seed of ["codex-freeze-", "an independent seed "]) for (const how of ["base64url", "base64"]) {
    const all = Array.from({ length: 1000 }, (_, index) => createHash("sha256").update(seed + index).digest().subarray(0, 16).toString(how));
    const known = all.filter(looksRandom);
    assert.ok(known.length > 985);
    for (const after of ["?k=", "/?k=", "#", "/#"]) assert.equal(known.filter((value) => hider().command("c", `curl https://x.example${after}${value}`).text.includes(value)).length, 0, `${how} ${after}`);
    t.diagnostic(`${seed}, ${how}: ${known.length} of 1000 look random, none of them left in four forms`);
  }
});

// ---- The whole way.

const file = (box) => join(folderOf(box), filesOf(box)[0]);
const KEYS = [VALUES["for addresses"], VALUES["two signs"], VALUES["a long row"], VALUES["a row in hexadecimal"]];
const FORMS = ["curl https://x.example?k=X", "curl https://x.example#X", "curl 'https://x.example:8443?a=1&k=X&b=2' -o a", "make https://x.example?next=/a/b\\&k=X"];
test("neither what is saved nor its export has one, and only the calls that had it are said to have lost something", async (t) => {
  const { box, pi, runs } = await answering();
  const commands = KEYS.flatMap((value) => [...FORMS.map((form) => form.replace("X", value)), "curl https://x.example?page=2"]);
  const all = await runs(...commands);
  for (const [index, value] of KEYS.entries()) await pi.call("send_mail", { to: "x", url: `https://x.example?k=${value}` }, `m${index}`);
  await written(pi);
  const { records, manifest } = await copyOf(box);
  for (const value of KEYS) for (const text of [textOf(box), JSON.stringify(records)]) assert.ok(!text.includes(bare(value)), value);
  assert.deepEqual([records, manifest.hidden_again.records], [read(box), 0]);
  for (const [index, request] of requestsOf(all).entries()) {
    const form = FORMS[index % (FORMS.length + 1)];
    if (!form) { assert.deepEqual([request.tool_call.command.text, request.losses], ["curl https://x.example?page=2", undefined]); assert.ok(!request.operation_evidence_complete.why.includes("hidden")); continue; }
    assert.match(request.tool_call.command.text, left(form));
    assert.ok(request.losses.some(({ at, what }) => at === "tool_call.command" && what === "hidden"));
    assert.deepEqual([request.operation_evidence_complete.value, request.operation_evidence_complete.why.includes("hidden"), request.decision_replayable.value, request.authorization_context_complete], [false, true, "unknown", YES]);
  }
  for (const request of requestsOf(read(box)).slice(commands.length)) { assert.match(request.tool_call.arguments.url, left("https://x.example?k=X")); assert.equal(request.operation_evidence_complete.value, false); }
  t.diagnostic(`${commands.length + KEYS.length} calls, ${records.length} records`);
});

test("a request alone hides it, and the same value in the user's message goes too", async () => {
  for (const value of KEYS) {
    const { box, pi, runs } = await answering({ message: `Get it with ${value} please.` });
    mergeSettings(box.runtimeDir, { delegate: {}, level: "strict" });
    pi.permissions.rules.checkStale(true);
    pi.ui.answer = () => "Deny";
    const all = await runs(`curl https://x.example?k=${value}`);
    assert.equal(all.filter(({ kind }) => kind === "delegate").length, 0);
    assert.match(requestsOf(all)[0].tool_call.command.text, left("curl https://x.example?k=X"));
    for (const text of [textOf(box), JSON.stringify((await copyOf(box)).records)]) assert.ok(!text.includes(bare(value)), value);
    assert.equal(requestsOf(all)[0].authorization_context_complete.value, false);
  }
});

test("the export hides it by itself where it was saved, in every kind of record, and lowers only what that touches", async () => {
  const { box, runs } = await answering();
  const all = await runs("git checkout HEAD~1", "make demo");
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const [request] = requestsOf(all), input = all.find(({ state }) => state === "built"), rules = all.filter(({ what }) => what === "rules").at(-1);
  const change = async (event, edit) => {
    writeFileSync(file(box), `${saved.map((record) => { const one = structuredClone(record); if (one.event === event) edit(one); return JSON.stringify(one); }).join("\n")}\n`);
    return (await copyOf(box)).records;
  };
  for (const value of KEYS) for (const address of ["https://x.example?k=X", "https://x.example#X"]) {
    const command = `curl ${address.replace("X", value)}`;
    const gone = (records) => assert.ok(!JSON.stringify(records).includes(bare(value)), command);
    const asked = await change(request.event, (one) => { one.tool_call.command.text = command; one.judged.offers = [{ text: command, prefix: command.split(" ") }]; });
    gone(asked);
    const [one, other] = requestsOf(asked);
    assert.match(one.tool_call.command.text, left(`curl ${address}`));
    assert.deepEqual([one.export.hidden.sort(), [...one.export.lowered].sort(), one.export.recorded], [["/judged/offers/0/prefix/1", "/judged/offers/0/text", "/tool_call/command/text"], ["decision_replayable", "operation_evidence_complete"], { operation_evidence_complete: request.operation_evidence_complete, decision_replayable: request.decision_replayable }]);
    assert.deepEqual([one.operation_evidence_complete, one.decision_replayable, one.authorization_context_complete, other], [{ value: false, why: ["hidden-in-export"] }, { value: "unknown", why: ["hidden-in-export"], verified: false }, YES, requestsOf(all)[1]]);
    // The same in what another tool was given.
    const tool = await change(request.event, (each) => { each.tool_call.arguments = { url: command.slice("curl ".length) }; });
    gone(tool);
    assert.deepEqual([requestsOf(tool)[0].export.hidden, requestsOf(tool)[0].operation_evidence_complete.value], [["/tool_call/arguments/url"], false]);
    assert.match(requestsOf(tool)[0].tool_call.arguments.url, left(address));
    const given = await change(input.event, (each) => { each.input.tool_call.command = command; });
    gone(given);
    assert.deepEqual([requestsOf(given)[0], given.find(({ state }) => state === "sent").delegate_input_complete], [request, { value: false, why: ["hidden-in-export"] }]);
    const ruled = await change(rules.event, (each) => { each.rules.commands = [{ exact: command, decision: "allow" }]; each.entries = [{ scope: "global", rule: { type: "command", prefix: command.split(" "), decision: "allow" } }]; });
    gone(ruled);
    assert.deepEqual([requestsOf(ruled)[0].decision_replayable.value, requestsOf(ruled)[0].operation_evidence_complete], ["unknown", request.operation_evidence_complete]);
  }
});
