// What permission diagnostics hide before anything is written, and what they say of it. Every secret here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";

import { runsCode, writtenInput } from "../../src/permissions/diagnostics/content.ts";
import { createHider, TEXT } from "../../src/permissions/diagnostics/hide.ts";
import { quick } from "../support/pace.mjs";

const NAMES = { home: "/Users/somebody", user: "somebody", host: "Somebodys-Mac.local" };
const hider = () => createHider("ab".repeat(32), NAMES);
const hide = (text, message) => { const record = hider().record(); return { ...record.finish(record.text("text", text, message)), losses: record.losses }; };
const S = "hunter2Secret";

test("a value is hidden in scripts, web addresses and options, and the rest of the command stays", () => {
  const cases = {
    [`python3 -c 'connect(user="a", password="${S}")'`]: /^python3 -c 'connect\(user="a", password="SECRET_\w{12}"\)'$/,
    [`python3 - <<'PY'\nd = {"api_key": "${S}"}\nPY`]: /^python3 - <<'PY'\nd = \{"api_key": "SECRET_\w{12}"\}\nPY$/,
    [`node -e 'fetch(u, { headers: { Authorization: "Bearer ${S}" } })'`]: /Authorization: "Bearer SECRET_\w{12}" \} \}\)'$/,
    [`node -e 'r.setRequestHeader("Authorization", "Bearer ${S}")'`]: /"Authorization", "Bearer SECRET_\w{12}"\)'$/,
    [`node -e 'if (password === "${S}") go()'`]: /password === "SECRET_\w{12}"\) go/,
    [`bash -c "python3 -c \\"password=\\\\\\"${S}\\\\\\"\\""`]: /password=\\\\\\"SECRET_\w{12}\\\\\\"/,
    [`curl "https://a.example/x?token=${S}"`]: /token=SECRET_\w{12}"$/,
    [`curl "https://a.example/x?key=${S}&v=2"`]: /\?key=SECRET_\w{12}&v=2"$/,
    [`curl -b "sid=${S}" https://a.example`]: /^curl -b "SECRET_\w{12}" https:/,
    [`curl -u admin:${S} https://a.example`]: /admin:SECRET_\w{12} https:/,
    [`mysql -u root -p${S} shop`]: /^mysql -u root -pSECRET_\w{12} shop$/,
    [`redis-cli -h h -a ${S} ping`]: /-a SECRET_\w{12} ping$/,
    [`sshpass -p ${S} ssh me@b.example`]: /^sshpass -p SECRET_\w{12} ssh/,
    [`TOKEN=${S} ./deploy`]: /^TOKEN=SECRET_\w{12} \.\/deploy$/,
  };
  for (const [command, kept] of Object.entries(cases)) {
    const { text, losses } = hide(command);
    assert.ok(!text.includes(S), text);
    assert.match(text, kept);
    assert.equal(losses[0]?.what, "hidden", command);
  }
});

test("a line of settings and a header are hidden in every text: files, messages, input; nothing that runs is", () => {
  const settings = `env:\n  ACCESS_KEY: ${S}\n  - DB_PWD: "${S}"\n  Authorization: Bearer ${S}\npassword = ${S}\nname: build\nrun: make password\n`;
  for (const message of [false, true]) {
    const { text } = hide(settings, message);
    assert.ok(!text.includes(S), text);
    assert.match(text, /name: build\nrun: make password\n$/);
  }
  assert.ok(!hide(`Call it with Authorization: Bearer ${S} please`, true).text.includes(S));
  assert.ok(!hide(`Use the header Bearer ${S}, not another`, true).text.includes(S));
  assert.equal(hide("Bearer authentication is what the site wants", true).text, "Bearer authentication is what the site wants");
  // Each on its own, and without a digit: nothing else finds these.
  for (const line of ["ACCESS_KEY: correcthorse", "password = correcthorse", "  - db_password: correcthorse", "client_secret: correcthorse # staging"]) assert.ok(!hide(`a: b\n${line}\n`).text.includes("correcthorse"), line);
  const code = "  password: str\n  token = get_token(user)\n  secret = config.secret\n  api_key: string\n";
  assert.equal(hide(code).text, code, "a type, a call and a name are no values");
  assert.equal(hide("password: required\ntoken: optional", true).text, "password: required\ntoken: optional", "nor are ordinary words in a message");
  const plainly = "uses: actions/checkout@8f4b7f84864484a7bf31766abe9204da3cbe65b3\nimage: postgres:16\n";
  assert.equal(hide(plainly).text, plainly, "only a name that is a secret's makes a line one");
  assert.match(hide(`TOKEN=${S} ./deploy --force`).text, /^TOKEN=SECRET_\w{12} \.\/deploy --force$/);
});

test("a quoted value of a setting is known without its quotes wherever else it is", () => {
  for (const setting of [`DB_PASSWORD: "${S}"`, `password = '${S}'`, `"password": "${S}",`, `  - token: ${S},`, `export API_KEY="${S}"`]) for (const message of [false, true]) {
    const record = hider().record();
    const made = record.finish([record.text("a", `x\n${setting}\ny`, message), record.text("b", `./login ${S} now`)]);
    assert.ok(!JSON.stringify(made).includes(S), JSON.stringify(made));
    assert.match(made[1].text, /^\.\/login SECRET_\w{12} now$/);
  }
  assert.equal(hide('DB_PASSWORD: "$DB_PASSWORD"').text, 'DB_PASSWORD: "$DB_PASSWORD"');
});

test("a plain word under a secret's name, and the full stop after a password, change nothing elsewhere", () => {
  const record = hider().record();
  const made = record.finish({ input: record.value("arguments", { auth: "balanced" }), level: "balanced" });
  assert.match(made.input.auth, /^SECRET_/);
  assert.equal(made.level, "balanced");
  const said = hider().record();
  assert.ok(!JSON.stringify(said.finish([said.text("a", `My password is ${S}.`, true), said.text("b", `./login ${S}`)])).includes(S));
});

test("a value found in one place is hidden wherever else it is in the record, and has the same name in every record", () => {
  const record = hider().record();
  const made = record.finish({ command: record.text("command", `export DB_PASSWORD=${S}; ./run --with ${S}`), said: record.text("message", `use ${S}`, true) });
  assert.ok(!JSON.stringify(made).includes(S));
  const [name] = /SECRET_\w{12}/.exec(made.command.text);
  assert.equal(made.said.text, `use ${name}`);
  assert.ok(hide(`TOKEN=${S} x`).text.includes(name), "the same in another record");
  assert.ok(!hide(`TOKEN=${S}2 x`).text.includes(name), "another value has another name");
  const elsewhere = createHider("cd".repeat(32), NAMES).record().text("text", `TOKEN=${S} x`);
  assert.ok(!elsewhere.text.includes(name), "and another computer names it otherwise");
});

test("arguments of any shape: a value under a secret's name, also a number, after such an option, and in a web address", () => {
  const record = hider().record();
  const value = record.finish(record.value("arguments", { headers: { Authorization: `Bearer ${S}`, "X-Api-Key": S }, args: ["--password", S, "x"], deep: [{ a: { password: 12345678 } }], url: `https://u:${S}@x.example/`, note: `密码是 ${S}`, plain: "stays" }));
  const text = JSON.stringify(value);
  assert.ok(!text.includes(S) && !text.includes("12345678"), text);
  assert.equal(value.plain, "stays");
  assert.deepEqual(record.losses.map((loss) => loss.at).sort(), ["arguments.args[1]", "arguments.deep[0].a.password", "arguments.headers.Authorization", "arguments.headers.X-Api-Key", "arguments.note", "arguments.url"]);
});

test("a name in an object can be a secret too, and a short user name goes from the home folder", () => {
  const record = createHider("ab".repeat(32), { home: "/Users/dev", user: "dev", host: "h" }).record();
  const token = `ghp_${"a1B2c3D4e5".repeat(3)}f6G7h8`;
  assert.ok(!JSON.stringify(record.value("arguments", { [token]: "x" })).includes(token));
  assert.match(record.text("text", "cat /Users/dev/x; npm run dev").text, /^cat \/Users\/user_\w{12}\/x; npm run dev$/);
});

test("what only stands for a value stays, and so do ordinary words", () => {
  for (const text of ["curl -H \"Authorization: Bearer $TOKEN\" https://x.example", "git commit -m 'explain what the password is for'", "node -e 'const { password } = require(\"./x\")'", "密码是什么？"]) assert.equal(hide(text).text, text);
});

test("the home folder, the user, the computer and email names are replaced; a path is still the same path", () => {
  const { text } = hide("cat /Users/somebody/x && ssh Somebodys-Mac.local && echo somebody && git config user.email bob.b@corp.example.com && git clone git@github.com:a/b.git");
  assert.ok(!/somebody|bob\.b/i.test(text), text);
  assert.match(text, /^cat \/Users\/user_\w{12}\/x && ssh host_\w{12} /);
  assert.match(text, /person_\w{12}@corp\.example\.com && git clone git@github\.com:a\/b\.git$/);
});

test("a folder's random name in a path is no secret, and a token in one is", () => {
  const record = hider().record();
  const folder = "/private/var/folders/h8/2kx9_qd13zz8fj4lq2v0000gn/T";
  assert.equal(record.paths("paths", folder), folder);
  assert.deepEqual(record.value("arguments", { path: `${folder}/x` }), { path: `${folder}/x` });
  assert.ok(!record.paths("paths", "/tmp/ghp_abcdefghijklmnopqrstuvwxyz0123456789").includes("ghp_"));
});

test("a long text keeps its beginning and its end, and says what is missing; a secret at the cut is not halved", () => {
  const end = "\nrm -rf ~/Documents";
  const filler = "echo a line of a long script\n".repeat(6000);
  const long = hide(`${filler}${end}`);
  assert.ok(long.text.startsWith("echo a line") && long.end.endsWith("rm -rf ~/Documents"));
  assert.equal(long.length, filler.length + end.length);
  assert.deepEqual(long.losses, [{ at: "text", what: "cut", before: long.length, after: long.text.length + long.end.length }]);
  // At each cut, moved over the secret one character at a time.
  for (const at of [TEXT.most - TEXT.end, 200_000 - TEXT.end]) for (let shift = 0; shift <= S.length + 6; shift += 3) {
    const secret = `TOKEN=${S}`;
    const before = "x ".repeat(100_000).slice(0, at - shift);
    const kept = hide(`${before} ${secret} ${"y ".repeat(100_000)}`.slice(0, 200_000));
    for (let from = 0; from + 6 <= S.length; from++) assert.ok(!`${kept.text}\n${kept.end}`.includes(S.slice(from, from + 6)), `${at} ${shift}`);
  }
  // Quotes that the cut would leave open, and a value whose name is in the part left out.
  const wrapped = hide(`bash -c 'curl -H "Authorization: Token ${S}" -u admin:${S} --token ${S} https://x.example\n${"echo ok\n".repeat(20_000)}'`);
  assert.ok(wrapped.end && !`${wrapped.text}${wrapped.end}`.includes(S), wrapped.text.slice(0, 200));
  const tail = `password = "${S}"\n${"y\n".repeat(20_000)}`;
  const parted = hide(`${"x\n".repeat(80_000)}${tail.slice(0, 11 + TEXT.end)}`);
  assert.ok(parted.end && !parted.end.includes(S), parted.end.slice(0, 60));
  const line = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo\n";
  const edge = (word) => `-----${word} PRIVATE ${"KEY"}-----\n`;
  const cut = hide(`${edge("BEGIN")}${line.repeat(5000)}${edge("END")}echo done`);
  assert.ok(!/QUJDREVG/.test(`${cut.text}${cut.end}`), "nothing of a long key");
  assert.match(cut.text, /echo done$/);
});

test("what is far too long or too deep is left out, and says so", () => {
  const { losses, ...kept } = hide("x".repeat(TEXT.whole + 1));
  assert.deepEqual(kept, { omitted: "too-long", length: TEXT.whole + 1 });
  assert.equal(losses[0].what, "omitted");
  let deep = "end";
  for (let level = 0; level < 40; level++) deep = { deep };
  const record = hider().record();
  assert.ok(JSON.stringify(record.value("arguments", deep)).includes("too-deep"));
  record.value("arguments", Array.from({ length: 20_000 }, (_, index) => index));
  assert.deepEqual(record.losses.map((loss) => loss.why), ["too-deep", "too-many"]);
});

test("hiding stays quick, also for text made to be slow", async () => {
  for (const [name, text] of Object.entries({
    shell: "git add -A && npm test -- --x=1 | tee out.log\n".repeat(2800), names: "a".repeat(128_000), assignments: "password=".repeat(14_000), open: `password="${"\\".repeat(120_000)}`,
    mysql: "mysql -x ".repeat(14_000), queries: "&a=b".repeat(32_000), mail: "a@b.".repeat(32_000), settings: "password: b ".repeat(20_000), headers: "bearer ".repeat(36_000), lines: "token = a\n".repeat(25_000), dots: `a.${"b.".repeat(60_000)}`, spaces: `password${" ".repeat(120_000)}`, quotes: "\"a\", ".repeat(24_000), said: "password is ".repeat(10_000),
  })) await quick(2000, async () => { hide(text); }, name);
});

test("which files run something, and what is kept of a file's text", () => {
  for (const path of ["/p/a.sh", "/p/a.PY", "/p/package.json", "/p/Makefile", "/p/.github/workflows/ci.yml", "/p/.git/hooks/pre-commit", "/p/.husky/pre-push", "/p/Dockerfile.dev", "/p/.vscode/tasks.json", "/h/.zshrc"]) assert.ok(runsCode(path), path);
  for (const path of ["/p/notes.md", "/p/data.json", "/p/src/style.css", "/p/deploy"]) assert.equal(runsCode(path), undefined, path);
  assert.equal(runsCode("/p/deploy", "#!/usr/bin/env python3\n"), "script", "known by its first line");

  assert.deepEqual(writtenInput({ path: "n.md", content: "one\ntwo" }, "/p/n.md", false), { input: { path: "n.md", content: { omitted: "file-content", length: 7, lines: 2 } }, left: [{ omitted: "file-content", length: 7, lines: 2 }] });
  const edit = writtenInput({ path: "a.sh", edits: [{ oldText: "a", newText: "rm -rf build" }] }, "/p/a.sh", false);
  assert.deepEqual([edit.input.edits, edit.kept, edit.left], [[{ oldText: "a", newText: "rm -rf build" }], "script", []]);
  const secret = writtenInput({ path: ".env.sh", content: "#!/bin/sh\nKEY=1" }, "/p/.env.sh", true);
  assert.deepEqual([secret.input.content.omitted, secret.kept], ["secret-file", undefined], "nothing of a file Pi must never open");
  const manifest = writtenInput({ path: "package.json", content: JSON.stringify({ name: "x", author: "somebody", scripts: { postinstall: "node x.js" } }) }, "/p/package.json", false);
  assert.deepEqual([JSON.parse(manifest.input.content), manifest.part], [{ scripts: { postinstall: "node x.js" } }, "runs-something"]);
});
