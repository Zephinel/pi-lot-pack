import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { settled, until } from "../../../test/support/time.mjs";

import * as deliveryAdapters from "../delivery-adapters.ts";
import * as notifierConfig from "../notifier-config.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";

function deliveryConfig(notificationSystem = "none") {
  return {
    notificationSystem,
    debug: false,
  };
}

async function waitForFile(filePath) {
  // Until the file holds something that five looks in a row find unchanged.
  let previousContent;
  let same = 0;
  return until(() => {
    if (!existsSync(filePath)) return undefined;
    const content = readFileSync(filePath, "utf8");
    same = content.length > 0 && content === previousContent ? same + 1 : 0;
    previousContent = content;
    return same >= 5 ? content : undefined;
  }, `stable content in ${filePath}`);
}

async function withFakeCommands(commandNames, callback) {
  const previousHome = process.env.HOME;
  const previousPath = process.env.PATH;
  const home = temporarySync("notifier-delivery-");
  const binDir = join(home, "bin");

  try {
    mkdirSync(binDir, { recursive: true });
    for (const commandName of commandNames) {
      const commandPath = join(binDir, commandName);
      writeFileSync(
        commandPath,
        `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/${commandName}.out"\n`,
        "utf8",
      );
      chmodSync(commandPath, 0o755);
    }

    process.env.HOME = home;
    process.env.PATH = previousPath ? `${binDir}:${previousPath}` : binDir;
    await callback(home);
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    if (previousPath === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = previousPath;
    }
    rmSync(home, { recursive: true, force: true });
  }
}

test("keeps module-private helpers out of the internal module API", () => {
  assert.equal("expandExecutablePath" in deliveryAdapters, false);
  assert.equal("defaultConfig" in notifierConfig, false);
});

test("terminal-notifier delivery uses the stable executable and arguments", async () => {
  await withFakeCommands(["terminal-notifier"], async (home) => {
    const result = await deliveryAdapters.notify(
      deliveryConfig("terminal-notifier"),
      "Build complete",
      "Ready for input",
    );

    assert.equal(result, true);
    assert.deepEqual(
      (await waitForFile(join(home, "terminal-notifier.out")))
        .trimEnd()
        .split("\n"),
      ["-title", "Build complete", "-message", "Ready for input"],
    );
  });
});

test("osascript delivery uses the stable executable and script shape", async () => {
  await withFakeCommands(["osascript"], async (home) => {
    const result = await deliveryAdapters.notify(
      deliveryConfig("osascript"),
      'Build "complete"',
      "Ready for input",
    );

    assert.equal(result, true);
    assert.deepEqual(
      (await waitForFile(join(home, "osascript.out"))).trimEnd().split("\n"),
      [
        "-e",
        'display notification "Ready for input" with title "Build \\"complete\\""',
      ],
    );
  });
});

test("Ghostty delivery is sent wherever the settings ask for it: over SSH or in tmux this process cannot tell that the terminal is Ghostty", () => {
  const before = process.env.TERM_PROGRAM;
  const originalWrite = process.stdout.write;
  const writes = [];
  process.stdout.write = function write(chunk) { writes.push(String(chunk)); return true; };
  try {
    process.env.TERM_PROGRAM = "tmux";
    assert.equal(deliveryAdapters.notify(deliveryConfig("ghostty"), "Done", "Ready"), true);
    assert.match(writes.join(""), /\]777;notify;Done;Ready/);
  } finally {
    process.stdout.write = originalWrite;
    if (before === undefined) delete process.env.TERM_PROGRAM; else process.env.TERM_PROGRAM = before;
  }
});

test("Ghostty delivery emits a sanitized OSC 777 notification", () => {
  const before = process.env.TERM_PROGRAM;
  process.env.TERM_PROGRAM = "ghostty";
  const originalWrite = process.stdout.write;
  const writes = [];

  process.stdout.write = function write(chunk) {
    writes.push(String(chunk));
    return true;
  };

  try {
    assert.equal(
      deliveryAdapters.notify(
        deliveryConfig("ghostty"),
        "Build;unsafe",
        "Ready\nnow",
      ),
      true,
    );
  } finally {
    process.stdout.write = originalWrite;
    if (before === undefined) delete process.env.TERM_PROGRAM; else process.env.TERM_PROGRAM = before;
  }

  assert.deepEqual(writes, [
    "\u001b]777;notify;Build unsafe;Ready now\u0007",
  ]);
});

test("default macOS sound delivery uses afplay and plays the event's default sound, or the one the settings name", async () => {
  await withFakeCommands(["afplay"], async (home) => {
    const platformDescriptor = Object.getOwnPropertyDescriptor(
      process,
      "platform",
    );
    Object.defineProperty(process, "platform", {
      ...platformDescriptor,
      value: "darwin",
    });

    const played = async (config) => {
      rmSync(join(home, "afplay.out"), { force: true });
      assert.equal(await deliveryAdapters.playSound(config, "complete"), true);
      return (await waitForFile(join(home, "afplay.out"))).trim();
    };
    try {
      const fallback = await played(deliveryConfig());
      assert.match(fallback, /\/sounds\/kalimba\.wav$/);
      assert.ok(existsSync(fallback), "the default sound comes with the notifier");
      // A sound made for another event can be chosen too.
      const chosen = await played({ ...deliveryConfig(), events: { complete: { tone: "knock" } } });
      assert.match(chosen, /\/sounds\/knock\.wav$/);
      assert.ok(existsSync(chosen));
      // A name that is no sound of the notifier, a path among them, is not played, and not counted as played.
      for (const tone of ["not-a-sound", "../../x", "constructor"]) {
        rmSync(join(home, "afplay.out"), { force: true });
        assert.equal(await deliveryAdapters.playSound(deliveryConfig(), "complete", tone), false, tone);
        assert.equal(existsSync(join(home, "afplay.out")), false, tone);
      }
    } finally {
      Object.defineProperty(process, "platform", platformDescriptor);
    }
  });
});

// Two event sounds close together ran into each other or played back to back (user, a subagent's sound and Pi's).
test("event sounds play one after another: each after the one before has ended and a gap; one that did not start holds nothing back", async () => {
  const { soundQueue, SOUND_GAP_MS, SOUND_WAIT_MS } = deliveryAdapters;
  // The queue's only clock: each wait is ended here, by hand.
  const waits = [];
  const queue = soundQueue((ms) => new Promise((resolve) => { waits.push({ ms, resolve }); }));
  const started = [];
  const player = (name, delivered = true) => {
    let end;
    const ended = new Promise((resolve) => { end = resolve; });
    return { start: () => { started.push(name); return { delivered: Promise.resolve(delivered), ended }; }, end: () => end() };
  };
  const [a, b, c, d] = [player("a"), player("b"), player("c", false), player("d")];
  const results = [queue(a.start), queue(b.start)];
  await settled();
  assert.deepEqual(started, ["a"], "the second waits while the first plays");
  assert.deepEqual(waits.map((wait) => wait.ms), [SOUND_WAIT_MS]);
  a.end();
  await settled();
  assert.deepEqual(started, ["a"], "then the gap");
  assert.deepEqual(waits.map((wait) => wait.ms), [SOUND_WAIT_MS, SOUND_GAP_MS]);
  waits[1].resolve();
  await settled();
  assert.deepEqual(started, ["a", "b"]);
  // b does not end: its longest wait lets the next ones through. c does not start, so d needs no gap after it.
  results.push(queue(c.start), queue(d.start));
  waits[2].resolve();
  await settled();
  assert.deepEqual(waits.map((wait) => wait.ms), [SOUND_WAIT_MS, SOUND_GAP_MS, SOUND_WAIT_MS, SOUND_GAP_MS]);
  assert.deepEqual(started, ["a", "b"]);
  waits[3].resolve();
  await settled();
  assert.deepEqual(started, ["a", "b", "c", "d"]);
  assert.deepEqual(await Promise.all(results), [true, true, false, true]);
  // A start that throws holds nothing back either.
  const e = player("e");
  const thrown = queue(() => { throw new Error("no player"); });
  waits[4].resolve(); // d's longest wait
  await settled();
  waits[5].resolve(); // d's gap
  assert.equal(await thrown, false);
  queue(e.start);
  await settled();
  assert.deepEqual(started.at(-1), "e");
});

test("bell delivery writes one BEL character", () => {
  const originalWrite = process.stdout.write;
  const writes = [];

  process.stdout.write = function write(chunk) {
    writes.push(String(chunk));
    return true;
  };

  try {
    assert.equal(deliveryAdapters.ringBell(), true);
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.deepEqual(writes, ["\u0007"]);
});

test("a sound with nothing to play says neither started nor failed; one whose player cannot start says failed", async () => {
  const { soundQueue } = await import("../delivery-adapters.ts");
  const turn = soundQueue(async () => {});
  assert.equal(await turn(() => ({ delivered: false, ended: Promise.resolve(), nothing: true })), undefined);
  assert.equal(await turn(() => ({ delivered: Promise.resolve(false), ended: Promise.resolve() })), false);
  assert.equal(await turn(() => ({ delivered: true, ended: Promise.resolve() })), true);
});
