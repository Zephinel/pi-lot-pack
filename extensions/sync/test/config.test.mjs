// This computer's sync settings: whether it syncs when Pi starts, its sync locations, and which items of each it
// joined. They stay on this computer: what a location is and how to reach it differs from computer to computer.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { chosen, loadConfig, newTargetId, updateConfig } from "../config.ts";
import { backendFor } from "../registry.ts";
import { readManifest, renderManifest, emptyManifest, addItem } from "../manifest.ts";
import { TEMPLATES } from "../templates.ts";

const file = (dir) => join(dir, "pi-lot-pack/sync.json");

test("which Pi sessions sync with a location: all, whole projects, or single sessions; what cannot be read is left out", () => {
  const dir = temporarySync("sync-config-");
  mkdirSync(join(dir, "pi-lot-pack"), { recursive: true });
  const base = { type: "fs", label: "Home", options: {}, joined: [] };
  writeFileSync(file(dir), JSON.stringify({ v: 1, targets: {
    all: { ...base, sessions: true },
    some: { ...base, sessions: { folders: ["--a--", 3], files: ["--b--/x.jsonl"] } },
    none: { ...base, sessions: "yes" },
  } }));
  const { targets } = loadConfig(dir).config;
  assert.deepEqual([targets.all.sessions, targets.some.sessions, "sessions" in targets.none], [true, { folders: ["--a--"], files: ["--b--/x.jsonl"] }, false]);
  const some = targets.some.sessions;
  assert.deepEqual(["--a--/new.jsonl", "--b--/x.jsonl", "--b--/y.jsonl"].map((path) => chosen(some, path)), [true, true, false]);
  assert.equal(chosen(true, "--c--/z.jsonl"), true);
});

test("with no settings file there are no locations, and Pi syncs when it starts once there are", () => {
  const dir = temporarySync("sync-config-");
  assert.deepEqual(loadConfig(dir), { config: { atStart: true, targets: {} } });
});

test("a change is made on the settings as they are in the file now, and other keys stay", () => {
  const dir = temporarySync("sync-config-");
  mkdirSync(join(dir, "pi-lot-pack"), { recursive: true });
  writeFileSync(file(dir), JSON.stringify({ v: 1, atStart: true, targets: {}, note: "mine" }));
  assert.equal(updateConfig(dir, (config) => ({ ...config, targets: { home: { type: "fs", label: "Home", options: { folder: "/x" }, joined: [] } } })), "saved");
  // Another window turns the start off meanwhile.
  const saved = JSON.parse(readFileSync(file(dir), "utf8"));
  writeFileSync(file(dir), JSON.stringify({ ...saved, atStart: false }));
  assert.equal(updateConfig(dir, (config) => ({ ...config, targets: { ...config.targets, home: { ...config.targets.home, joined: ["settings"] } } })), "saved");
  const now = JSON.parse(readFileSync(file(dir), "utf8"));
  assert.equal(now.atStart, false);
  assert.deepEqual(now.targets.home.joined, ["settings"]);
  assert.equal(now.note, "mine");
});

test("a settings file that cannot be read is said, and is never written over", () => {
  const dir = temporarySync("sync-config-");
  mkdirSync(join(dir, "pi-lot-pack"), { recursive: true });
  writeFileSync(file(dir), "{ not json");
  assert.deepEqual(loadConfig(dir), { config: { atStart: true, targets: {} }, unusable: true });
  assert.equal(updateConfig(dir, (config) => ({ ...config, atStart: false })), "unusable");
  assert.equal(readFileSync(file(dir), "utf8"), "{ not json");
});

test("a location that is not usable is left out, and the others stay", () => {
  const dir = temporarySync("sync-config-");
  mkdirSync(join(dir, "pi-lot-pack"), { recursive: true });
  writeFileSync(file(dir), JSON.stringify({ v: 1, atStart: false, targets: {
    home: { type: "fs", label: "Home", options: { folder: "/x" }, joined: ["a"] },
    "Bad Id": { type: "fs", label: "x", options: {}, joined: [] },
    nolabel: { type: "fs", options: {}, joined: [] },
  } }));
  const { config } = loadConfig(dir);
  assert.deepEqual(Object.keys(config.targets), ["home"]);
  assert.equal(config.atStart, false);
});

test("a new location's id comes from its name and is not one in use", () => {
  assert.equal(newTargetId("Home NAS", {}), "home-nas");
  assert.equal(newTargetId("Home NAS", { "home-nas": {} }), "home-nas-2");
  assert.equal(newTargetId("家里的 NAS", {}), "nas");
  assert.equal(newTargetId("家里", {}), "location");
});

test("a location is reached through the driver of its type, with a folder of its own for what the driver keeps", () => {
  const dir = temporarySync("sync-config-");
  assert.equal(typeof backendFor(dir, "home", { type: "fs", label: "Home", options: { folder: "/x" }, joined: [] }).list, "function");
  assert.equal(backendFor(dir, "home", { type: "s3", label: "Home", options: {}, joined: [] }), "type");
  assert.equal(backendFor(dir, "home", { type: "fs", label: "Home", options: {}, joined: [] }), "options");
  assert.equal(existsSync(join(dir, "pi-lot-pack/sync/targets")), false, "nothing is made before it is used");
});

test("the templates' items are usable items, none of them twice, and none among them overlap", () => {
  let manifest = emptyManifest();
  const ids = new Set();
  for (const template of TEMPLATES) {
    assert.ok(template.items.length > 0, template.id);
    for (const { caution: _caution, ...item } of template.items) {
      assert.ok(!ids.has(item.id), item.id);
      ids.add(item.id);
      const added = addItem(manifest, item);
      assert.ok(!("taken" in added), `${item.id}: ${JSON.stringify(added)}`);
      manifest = added;
    }
  }
  assert.deepEqual(readManifest(renderManifest(manifest)).problems, []);
  // Pi's settings leave out what is this computer's own, and its local packages stay here.
  const settings = TEMPLATES.flatMap((one) => one.items).find((item) => item.path === "settings.json");
  assert.equal(settings.json.mode, "omit");
  assert.ok(settings.json.keys.includes("deviceId"));
  assert.equal(settings.json.keepLocalPackages, true);
  // What runs as code on another computer is not chosen for the user.
  const code = TEMPLATES.flatMap((one) => one.items).find((item) => item.path === "extensions");
  assert.equal(code.caution, true);
  // The permission settings are not in any template: they are moved with their own export.
  assert.ok(!TEMPLATES.flatMap((one) => one.items).some((item) => item.path.startsWith("pi-lot-pack/permissions")));
});

test("Pi's settings from the template keep this computer's paths here: its shell, sessions, extensions, skills, prompts, themes, its update command and proxy", () => {
  const settings = TEMPLATES.find((template) => template.id === "pi").items.find((item) => item.path === "settings.json");
  assert.equal(settings.json.mode, "omit");
  for (const key of ["deviceId", "shellPath", "sessionDir", "extensions", "skills", "prompts", "themes", "selfUpdateCommand", "httpProxy"]) assert.ok(settings.json.keys.includes(key), key);
  assert.equal(settings.json.keepLocalPackages, true);
});

test("a location removed on this computer takes what this computer remembers of it along: one added again with its name starts anew", async () => {
  const { syncAll, removeTarget } = await import("../service.ts");
  const { addToList } = await import("./list.mjs");
  const dir = temporarySync("sync-remove-");
  const agentDir = join(dir, "agent");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "keybindings.json"), "{}");
  const add = (folder) => updateConfig(agentDir, (config) => ({ ...config, targets: { ...config.targets, work: { type: "fs", label: "Work", options: { folder }, joined: ["keys"] } } }));
  const item = { id: "keys", path: "keybindings.json", kind: "file" };
  assert.equal(add(join(dir, "old")), "saved");
  assert.equal(await addToList(backendFor(agentDir, "work", loadConfig(agentDir).config.targets.work), item), "done");
  const now = new Date(Date.UTC(2026, 0, 1));
  assert.ok(Array.isArray(await syncAll(agentDir, { now, message: "t" })));
  assert.equal(await removeTarget(agentDir, "work"), "removed");
  assert.equal(loadConfig(agentDir).config.targets.work, undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), "utf8")).targets.work, undefined);
  assert.equal(existsSync(join(agentDir, "pi-lot-pack/sync/targets/work")), false);
  // Added again, with the same name, on a new empty folder: a first sync there, not a location that went missing.
  assert.equal(add(join(dir, "new")), "saved");
  const [again] = await syncAll(agentDir, { now, message: "t" });
  assert.equal(again.error, undefined);
});

test("items added on this computer are kept as pending, each checked; the next sync puts them on the list, turns them on, and says so", async () => {
  const { syncAll } = await import("../service.ts");
  const { report } = await import("../report.ts");
  const dir = temporarySync("sync-pending-");
  const agentDir = join(dir, "agent");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "keybindings.json"), "{}");
  const keys = { id: "keys", path: "keybindings.json", kind: "file" };
  // One changed by hand into one that is not usable is left out.
  const bad = { id: "own", path: "pi-lot-pack/sync.json", kind: "file" };
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(file(agentDir), JSON.stringify({ v: 1, atStart: true, targets: { work: { type: "fs", label: "Work", options: { folder: join(dir, "t") }, joined: [], pending: [keys, bad] } } }));
  assert.deepEqual(loadConfig(agentDir).config.targets.work.pending, [keys]);
  const outcomes = await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "t" });
  assert.equal(readFileSync(join(dir, "t", "keybindings.json"), "utf8"), "{}");
  assert.deepEqual(readManifest(readFileSync(join(dir, "t", "_sync/items.json"), "utf8")).items.map((item) => item.id), ["keys"]);
  const work = loadConfig(agentDir).config.targets.work;
  assert.equal(work.pending, undefined);
  assert.deepEqual(work.joined, ["keys"]);
  assert.equal(report(outcomes).text, "Added 1 item to Work.\nSynced. Nothing changed on this computer.");
});

test("an added item that another item on the list has the id or path of is said after the sync", async () => {
  const { report } = await import("../report.ts");
  const result = { manifest: {}, planned: [], notJoined: [], done: [], waiting: [], problems: [], changedHere: [], held: [{ id: "keys", path: "keybindings.json", why: "id" }] };
  const said = report([{ id: "work", label: "Work", result }]);
  assert.equal(said.text, "keybindings.json was not added to Work because another item there has the same name or path, or different settings. The location's page in /sync says why.\nSynced. Nothing changed on this computer.");
  assert.equal(said.warning, true);
});

test("a location whose driver folder cannot be removed stays a location, and what it remembers is gone", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const { removeTarget } = await import("../service.ts");
  const dir = temporarySync("sync-remove-fail-");
  const agentDir = join(dir, "agent");
  mkdirSync(join(agentDir, "pi-lot-pack/sync/targets/work/inside"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), JSON.stringify({ targets: { work: { "a.md": { hash: "h", rev: "r", item: "a" } } } }));
  assert.equal(updateConfig(agentDir, (config) => ({ ...config, targets: { work: { type: "fs", label: "Work", options: { folder: join(dir, "t") }, joined: [] } } })), "saved");
  chmodSync(join(agentDir, "pi-lot-pack/sync/targets/work"), 0o500);
  try {
    assert.equal(await removeTarget(agentDir, "work"), "failed");
  } finally {
    chmodSync(join(agentDir, "pi-lot-pack/sync/targets/work"), 0o700);
  }
  assert.ok(loadConfig(agentDir).config.targets.work);
  assert.equal(JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), "utf8")).targets.work, undefined);
});

test("when one of several locations did not sync, the result does not say it all synced", async () => {
  const { report } = await import("../report.ts");
  const result = { manifest: {}, planned: [], notJoined: [], done: [], waiting: [], problems: [], changedHere: [] };
  const said = report([{ id: "home", label: "Home", result }, { id: "work", label: "Work", error: "NETWORK" }]);
  assert.equal(said.text, "Work could not be reached. Check the network connection. For a network folder, make sure that it is connected.\nSynced with the other locations. Nothing changed on this computer.");
  assert.equal(said.warning, true);
  assert.equal(report([{ id: "home", label: "Home", result }]).text, "Synced. Nothing changed on this computer.");
});

test("a sync says which Pi sessions did not sync and why, and how many newer ones this computer gets the next time Pi starts from the shell", async () => {
  const { report } = await import("../report.ts");
  const result = { manifest: {}, planned: [], notJoined: [], done: [], waiting: [], problems: [], changedHere: [] };
  const none = { pushed: [], fetched: [], conflicts: [], problems: [] };
  const fetched = (path) => ({ path, text: "", latest: 0, against: null });
  assert.equal(report([{ id: "home", label: "Home", result, sessions: { ...none, pushed: ["--a--/x.jsonl"] } }]).text, "Synced. Nothing changed on this computer.", "pushed only: nothing more to say");
  const one = report([{ id: "home", label: "Home", result, sessions: { ...none, fetched: [fetched("--a--/x.jsonl")] } }]);
  assert.equal(one.text, "Synced. Nothing changed on this computer.\n1 Pi session is newer on Home. This computer gets it the next time Pi starts from your shell.");
  assert.equal(one.warning, false);
  const said = report([
    { id: "home", label: "Home", result, sessions: { ...none, fetched: [fetched("--a--/x.jsonl"), fetched("--b--/y.jsonl")], conflicts: ["--a--/z.jsonl"], problems: [{ side: "local", path: "--a--/v.jsonl", why: "version" }, { side: "remote", path: "--b--", why: "link" }] } },
    { id: "work", label: "Work", result, sessions: { ...none, conflicts: ["--a--/z.jsonl", "--b--/w.jsonl"], error: "NETWORK" } },
  ]);
  assert.equal(said.text, [
    "1 Pi session differs on this computer and on Home in a way that cannot be combined. Neither copy was changed.",
    "The Pi session --a--/v.jsonl on this computer was not synced because this version cannot read its format.",
    "The Pi sessions in --b-- on Home were not synced because that folder is a link.",
    "Pi's sessions did not sync with Work. Work could not be reached. Check the network connection. For a network folder, make sure that it is connected.",
    "2 Pi sessions differ on this computer and on Work in a way that cannot be combined. Neither copy was changed.",
    "Synced. Nothing changed on this computer.",
    "2 Pi sessions are newer on Home. This computer gets them the next time Pi starts from your shell.",
  ].join("\n"));
  assert.equal(said.warning, true);
});

test("a name from a location is shown as text: a control character in it neither styles the screen nor starts a line", async () => {
  const { report } = await import("../report.ts");
  const { words } = await import("../copy.ts");
  const path = "agents/\x1b]0;title\x07x\n.md";
  const result = { manifest: {}, planned: [], notJoined: [], done: [], waiting: [], problems: [{ side: "remote", path, why: "name" }], changedHere: [] };
  const said = report([{ id: "home", label: "Home", result }]).text;
  assert.equal(said.split("\n")[0], "agents/\\u001b]0;title\\u0007x\\n.md on Home was not synced because its name is not usable on every computer.");
  assert.doesNotMatch(said, /[\x00-\x08\x0b-\x1f\x7f]/);
  assert.equal(words.location.itemLeftOut("a‮b", "id"), "The item a\\u202eb is not used because its id is not usable.");
});

test("the items added are said by their paths: one, two, three, and past three the first two and how many more", async () => {
  const { words } = await import("../copy.ts");
  assert.equal(words.location.added(["settings.json"]), "Added settings.json. The next sync puts it on this location.");
  assert.equal(words.location.added(["a", "b"]), "Added a and b. The next sync puts them on this location.");
  assert.equal(words.location.added(["a", "b", "c"]), "Added a, b and c. The next sync puts them on this location.");
  assert.equal(words.location.added(["a", "b", "c", "d", "e"]), "Added a, b and 3 more. The next sync puts them on this location.");
});
