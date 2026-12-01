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
import { until } from "../../../test/support/time.mjs";

import * as deliveryAdapters from "../delivery-adapters.ts";
import * as eventAdapters from "../event-adapters.ts";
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
  const home = temporarySync("pi-notifier-delivery-");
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
  assert.equal("readToolName" in eventAdapters, false);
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

test("Ghostty delivery emits a sanitized OSC 777 notification", () => {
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
