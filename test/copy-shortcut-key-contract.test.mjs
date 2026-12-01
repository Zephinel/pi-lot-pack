import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import test from "node:test";
import { matchesKey } from "@earendil-works/pi-tui";
import { stripTypeScriptTypes } from "node:module";
import { createHash } from "node:crypto";
import { temporarySync } from "./support/temporary.mjs";
const archive = new URL("./fixtures/copy-shortcut-reference-keys.zip", import.meta.url);
const reference = execFileSync("python3", ["-c", "import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read('reference-keys-1.0.1.ts'))", archive.pathname]);
assert.equal(createHash("sha256").update(reference).digest("hex"), "b8a0a4b8fa9da8a7fc6af8576bc3964803d59a163abfadcca42b9b28e121be99");
const official101 = await import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(reference.toString())).toString("base64"));
const parsers = [["0.74.2", matchesKey], ["1.0.1 reference only", official101.matchesKey]];

const clearCases = Array.from({length:15},(_,i)=>{
  const modifiers=['ctrl','alt','shift','super'].filter((_,bit)=>(i+1)&(1<<bit));
  const configured=modifiers.join('+')+'+clear';
  return modifiers.length===1 && ['ctrl','shift'].includes(modifiers[0])
    ? [configured,configured,modifiers[0]==='ctrl' ? '\x1bOe' : '\x1b[e']
    : [configured,'ctrl+alt+y','\x1b[121;7u'];
});
const entry = new URL("../extensions/copy-shortcut/index.ts", import.meta.url).href;
for (const [configured, expected, chord] of [
  ["ctrl+alt+y", "ctrl+alt+y", "\x1b[121;7u"],
  [" Control + Y ", "ctrl+y", "\x19"],
  ["option+y", "alt+y", "\x1by"],
  ["cmd+y", "super+y", "\x1b[121;9u"],
  ["COMMAND+y", "super+y", "\x1b[121;9u"],
  [" ctrl + SHIFT + a ", "ctrl+shift+a", "\x1b[97;6u"],
  ["alt+;", "alt+;", "\x1b[59;3u"],
  ["ctrl+space", "ctrl+space", "\x1b[32;5u"],
  ["shift+tab", "shift+tab", "\x1b[Z"],
  ["super+enter", "super+enter", "\x1b[13;9u"],
  ["ctrl+backspace", "ctrl+backspace", "\x1b[127;5u"],
  ["alt+up", "alt+up", "\x1bp"],
  ["ctrl+delete", "ctrl+delete", "\x1b[3;5~"],
  ...clearCases,
  ...["meta+y", "ctrl+ctrl+y", "ctrl++y", "weird+y", "shift", "y", "ctrl+f0", "ctrl+f12", "ctrl+f13", "ctrl+f1", "ctrl+control+y", "ctrl+💡", "ctrl+y+", "+y", "ctrl+option+alt+y", "Ctrl", " ", ...["ctrl","alt","shift","super"].flatMap(mod => [mod+"+escape",mod+"+esc"])].map(key => [key, "ctrl+alt+y", "\x1b[121;7u"]),
]) {
  test(`configured ${configured} registers a supported chord without clipboard`, () => {
    const home = temporarySync("copy-key-contract-");
    try {
      mkdirSync(join(home, "agent/pi-lot-pack"), { recursive: true });
      writeFileSync(join(home, "agent/pi-lot-pack/copy-shortcut.json"), JSON.stringify({ shortcut: configured }));
      const child = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e",
        `import extension from ${JSON.stringify(entry)};
        const events=new Map(),warnings=[];let key;
        extension({on(name,fn){events.set(name,fn)},registerShortcut(value){key=value}});
        events.get('session_start')?.({}, {ui:{notify(message,level){warnings.push({message,level})}}});
        process.stdout.write(JSON.stringify({key,warnings}));`],
        { env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: join(home, "agent") }, encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const registration=JSON.parse(child.stdout);
      assert.equal(registration.key, expected);
      const rejected=expected === "ctrl+alt+y" && configured !== "ctrl+alt+y";
      assert.equal(registration.warnings.length,rejected ? 1 : 0);
      if(rejected) assert.equal(registration.warnings[0].level,"warning");
      for(const [version,parser] of parsers) {
        assert.equal(parser("y",registration.key),false,version+" naked letter");
        assert.equal(parser(chord,registration.key),true,version+" registered payload");
      }
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
}

// Exhaust the configured base-key alphabet and every nonempty modifier set.
// Registration/warnings are read through the actual entrypoint, never its helper.
test('C02 full configuration alphabet matches both official parsers', () => {
  const special = {enter:13,return:13,space:32,tab:9,backspace:127,delete:57426,insert:57425,up:57419,down:57420,left:57417,right:57418,home:57423,end:57424,pageup:57421,pagedown:57422};
  const symbols = "`-=[]\\;',./!@#$%^&*()_|~{}:<>?";
  const keys = [...'abcdefghijklmnopqrstuvwxyz0123456789', ...symbols, '"', ...Object.keys(special), 'clear', 'escape', 'esc', ...Array.from({length:26},(_,i)=>'f'+i)];
  const cases=[];
  for(let mask=1;mask<16;mask++) for(const key of keys) {
    const mods=['shift','alt','ctrl','super'].filter((_,bit)=>mask & (1<<bit));
    const accepted=key!=='"' && !['escape','esc'].includes(key) && !/^f\d+$/.test(key) && (key!=='clear' || mask===1 || mask===4);
    const configured=mods.join('+')+'+'+key;
    const expected=accepted ? ['ctrl','alt','shift','super'].filter(m=>mods.includes(m)).join('+')+'+'+key : 'ctrl+alt+y';
    const payload=!accepted ? '\x1b[121;7u' : key==='clear' ? (mask===4?'\x1bOe':'\x1b[e') : `\x1b[${special[key]??key.charCodeAt(0)};${mask+1}u`;
    cases.push({configured,expected,payload,accepted});
  }
  const home=temporarySync('copy-alphabet-');
  try {
    const config=join(home,'agent/pi-lot-pack/copy-shortcut.json');mkdirSync(join(home,'agent/pi-lot-pack'),{recursive:true});
    const child=spawnSync(process.execPath,['--no-warnings','--input-type=module','-e',`
      import fs from 'node:fs';
      // The input is read before the extension loads: Pi's package, loaded with it, leaves standard input non-blocking.
      const inputs=JSON.parse(fs.readFileSync(0,'utf8')); const rows=[];
      const { default: extension } = await import(${JSON.stringify(entry)});
      for(const item of inputs) {
        fs.writeFileSync(${JSON.stringify(config)},JSON.stringify({shortcut:item.configured}));
        const events=new Map(),warnings=[];let key;
        extension({on(n,f){events.set(n,f)},registerShortcut(k){key=k}});
        events.get('session_start')?.({}, {ui:{notify(message,level){warnings.push({message,level})}}});
        rows.push({key,warnings});
      }process.stdout.write(JSON.stringify(rows));
    `],{env:{...process.env,HOME:home,PI_CODING_AGENT_DIR:join(home,'agent')},input:JSON.stringify(cases),encoding:'utf8',maxBuffer:4*1024*1024});
    assert.equal(child.status,0,child.stderr);const rows=JSON.parse(child.stdout);assert.equal(rows.length,cases.length);
    for(let i=0;i<cases.length;i++) {
      const c=cases[i],r=rows[i];assert.equal(r.key,c.expected,c.configured);
      assert.equal(r.warnings.length,c.accepted?0:1,c.configured);
      for(const [version,parse] of parsers) {assert.equal(parse(c.payload,r.key),true,version+' '+c.configured);assert.equal(parse('y',r.key),false);}
    }
    console.log(JSON.stringify({configurations:cases.length,parsers:parsers.map(([v])=>v),clipboardCalls:0}));
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("the keys Pi keeps for itself are copied from Pi as they are: a change in Pi fails here", async () => {
  const { readFileSync } = await import("node:fs");
  const runner = readFileSync(new URL("../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/runner.js", import.meta.url), "utf8");
  const list = /RESERVED_KEYBINDINGS_FOR_EXTENSION_CONFLICTS = \[([^\]]*)\]/.exec(runner)?.[1];
  assert.ok(list, "Pi still has the list");
  const pis = [...list.matchAll(/"([^"]+)"/g)].map((found) => found[1]);
  const { PI_RESERVED } = await import("../extensions/copy-shortcut/index.ts");
  assert.deepEqual([...PI_RESERVED], pis);
});
