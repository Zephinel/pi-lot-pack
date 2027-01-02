import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { stays, until } from "../../../test/support/time.mjs";

import { temporarySync } from "../../../test/support/temporary.mjs";

const notifierPath = "../index.ts";

async function withNotifier(config, callback, piOverrides = {}, terminal = undefined) {
  const previousHome = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const home = temporarySync("notifier-test-");

  try {
    const configDir = join(home, "agent", "pi-lot-pack");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "notifier.json"),
      `${JSON.stringify(config, null, 2)}\n`,
      "utf8",
    );

    process.env.HOME = home;
    process.env.PI_CODING_AGENT_DIR = join(home, "agent");
    const module = await import(
      `${notifierPath}?test=${Date.now()}-${Math.random()}`,
    );
    const eventHandlers = new Map();
    const piHandlers = new Map();
    module.default({
      on: (event, handler) => piHandlers.set(event, handler),
      registerCommand: () => undefined,
      events: {
        on: (event, handler) => eventHandlers.set(event, handler),
      },
      ...piOverrides,
    }, terminal);
    // A session someone sees: one without a UI sends nothing.
    piHandlers.get("session_start")?.({ type: "session_start", reason: "startup" }, { hasUI: true });

    await callback(eventHandlers, piHandlers, home);
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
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

test("command hooks expand $HOME in command.path and render templates", async () => {
  await withNotifier(
    {
      enabled: true,
      sound: false,
      notification: false,
      bell: false,
      command: {
        enabled: true,
        path: "$HOME/bin/pi-hook",
        args: ["{event}", "{message}"],
      },
      events: {
        complete: {
          sound: false,
          notification: false,
          bell: false,
          command: true,
        },
      },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      writeFileSync(
        join(home, "bin", "pi-hook"),
        '#!/bin/sh\nprintf "%s|%s" "$1" "$2" > "$HOME/hook.out"\n',
        "utf8",
      );
      chmodSync(join(home, "bin", "pi-hook"), 0o755);

      piHandlers.get("agent_start")({});
      piHandlers.get("agent_end")({});
      piHandlers.get("agent_settled")({ aborted: false });

      // In the command's arguments, {message} is the message as sent: its template filled.
      assert.match(
        await waitForFile(join(home, "hook.out")),
        /^complete\|Ready for input · \d{4}-\d{2}-\d{2}T/,
      );
    },
  );
});

test("soundCommand expands $HOME before spawning", async () => {
  await withNotifier(
    {
      enabled: true,
      sound: true,
      notification: false,
      bell: false,
      soundCommand: "$HOME/bin/sound-hook",
      events: {
        complete: {
          sound: true,
          notification: false,
          bell: false,
          command: false,
        },
      },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      writeFileSync(
        join(home, "bin", "sound-hook"),
        '#!/bin/sh\nprintf "%s" "$1" > "$HOME/sound.out"\n',
        "utf8",
      );
      chmodSync(join(home, "bin", "sound-hook"), 0o755);

      piHandlers.get("agent_start")({});
      piHandlers.get("agent_end")({});
      piHandlers.get("agent_settled")({ aborted: false });

      assert.match(
        await waitForFile(join(home, "sound.out")),
        /sounds\/kalimba\.wav$/,
      );
    },
  );
});

// Only the queue itself was tested, so the events' path could go back to playing at once.
test("the sounds of events in a row play one after another, each once the one before has ended", async () => {
  await withNotifier(
    {
      enabled: true,
      sound: true,
      notification: false,
      bell: false,
      soundCommand: "$HOME/bin/sound-hook",
      events: {
        complete: { sound: true, notification: false, bell: false, command: false },
        error: { sound: true, notification: false, bell: false, command: false },
      },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      // Plays until the test lets it end (go-<sound>), and at most about ten seconds, so that a failed test leaves no process.
      writeFileSync(
        join(home, "bin", "sound-hook"),
        '#!/bin/sh\nname=$(basename "$1")\necho "start $name" >> "$HOME/sounds.log"\ni=0\nwhile [ ! -e "$HOME/go-$name" ] && [ $i -lt 500 ]; do sleep 0.02; i=$((i+1)); done\necho "end $name" >> "$HOME/sounds.log"\n',
        "utf8",
      );
      chmodSync(join(home, "bin", "sound-hook"), 0o755);
      const log = () => (existsSync(join(home, "sounds.log")) ? readFileSync(join(home, "sounds.log"), "utf8").trim().split("\n") : []);

      piHandlers.get("agent_start")({});
      piHandlers.get("agent_end")({});
      piHandlers.get("agent_settled")({ aborted: false });
      piHandlers.get("agent_start")({});
      piHandlers.get("agent_end")({ messages: [{ role: "assistant", stopReason: "error", errorMessage: "overloaded" }] });
      piHandlers.get("agent_settled")({ aborted: false });

      await until(() => log().includes("start kalimba.wav"), "the first sound starts");
      await stays(() => !log().includes("start trombone.wav"), "the second waits while the first plays");
      writeFileSync(join(home, "go-kalimba.wav"), "");
      await until(() => log().includes("start trombone.wav"), "the second starts once the first ended");
      writeFileSync(join(home, "go-trombone.wav"), "");
      await until(() => log().includes("end trombone.wav"), "the second ends");
      assert.deepEqual(log(), ["start kalimba.wav", "end kalimba.wav", "start trombone.wav", "end trombone.wav"]);
    },
  );
});

test("timestamps use local ISO offset in templates and debug log", async () => {
  await withNotifier(
    {
      enabled: true,
      debug: true,
      sound: false,
      notification: false,
      bell: false,
      command: {
        enabled: true,
        path: "$HOME/bin/time-hook",
        args: ["{timestamp}"],
      },
      events: {
        complete: {
          sound: false,
          notification: false,
          bell: false,
          command: true,
        },
      },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      writeFileSync(
        join(home, "bin", "time-hook"),
        '#!/bin/sh\nprintf "%s" "$1" > "$HOME/time.out"\n',
        "utf8",
      );
      chmodSync(join(home, "bin", "time-hook"), 0o755);

      piHandlers.get("agent_start")({});
      piHandlers.get("agent_end")({});
      piHandlers.get("agent_settled")({ aborted: false });

      const timestamp = await waitForFile(join(home, "time.out"));
      assert.match(
        timestamp,
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/,
      );
      assert.equal(timestamp.endsWith("Z"), false);

      const debugOutput = await waitForFile(
        join(home, "agent", "pi-lot-pack", "notifier.debug.log"),
      );
      assert.match(
        debugOutput,
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2} /,
      );
    },
  );
});

test("command registration failures do not disable notifications", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        events: {
          complete: {
            sound: false,
            notification: false,
            bell: true,
            command: false,
          },
        },
      },
      async (_eventHandlers, piHandlers) => {
        piHandlers.get("agent_start")({});
        piHandlers.get("agent_end")({});
        piHandlers.get("agent_settled")({ aborted: false });
      },
      {
        registerCommand: () => {
          throw new Error("duplicate command");
        },
      },
    ),
  );

  assert.equal(bells, 1);
});

test("registers the stable notifier command names", async () => {
  const commandNames = [];

  await withNotifier(
    { enabled: true },
    async () => undefined,
    {
      registerCommand: (name) => {
        commandNames.push(name);
      },
    },
  );

  assert.deepEqual(commandNames, ["notifier"]);
});

test("notifier command exposes completions, usage fallback, and working aliases", async () => {
  const commands = new Map();
  const notifications = [];

  await withNotifier(
    { enabled: true },
    async () => {
      const command = commands.get("notifier");
      assert.equal(command.description, "Choose which notifications are sent, or turn them on or off");
      assert.equal(command.argumentHint, "status | enable | disable | toggle");

      const completions = command.getArgumentCompletions("");
      assert.deepEqual(
        completions.map((completion) => completion.value),
        ["status", "enable", "disable", "toggle"],
      );
      assert.match(
        completions.find((completion) => completion.value === "status").description,
        /on or off/i,
      );
      assert.deepEqual(
        command.getArgumentCompletions("dis").map((completion) => completion.value),
        ["disable"],
      );

      const ctx = {
        ui: {
          notify(message, type) {
            notifications.push({ message, type });
          },
        },
      };
      await command.handler("mystery", ctx);
      assert.equal(notifications.at(-1).type, "warning");
      assert.match(notifications.at(-1).message, /Usage: \/notifier <command>/);
      assert.match(notifications.at(-1).message, /status - Show whether notifications are on or off/);

      await command.handler("disable", ctx);
      assert.match(notifications.at(-1).message, /Notifications are off\./);
      await command.handler("enable", ctx);
      assert.match(notifications.at(-1).message, /Notifications are on\./);
      await command.handler("toggle", ctx);
      assert.match(notifications.at(-1).message, /Notifications are off\./);
      await command.handler("status", ctx);
      assert.match(notifications.at(-1).message, /Notifications are off\./);
    },
    {
      registerCommand: (name, command) => {
        commands.set(name, command);
      },
    },
  );
});

async function countBells(callback) {
  const originalWrite = process.stdout.write;
  let bells = 0;

  process.stdout.write = function write(chunk, ...args) {
    if (chunk === "\u0007") {
      bells += 1;
      return true;
    }

    return originalWrite.call(this, chunk, ...args);
  };

  try {
    await callback();
    return bells;
  } finally {
    process.stdout.write = originalWrite;
  }
}

test("spawn errors and backend skips do not create a debug log when debug is false", async () => {
  let debugLogExisted = false;
  await withNotifier(
    {
      enabled: true,
      sound: false,
      notification: false,
      bell: false,
      notificationSystem: "none",
      debug: false,
      command: {
        enabled: true,
        path: "$HOME/bin/nonexistent-command",
        args: ["{title}"],
      },
      events: {
        permission: {
          sound: false,
          notification: true,
          bell: false,
          command: true,
        },
      },
    },
    async (eventHandlers, _piHandlers, home) => {
      const debugLogPath = join(
        home,
        "agent",
        "pi-lot-pack",
        "notifier.debug.log",
      );
      eventHandlers.get("notifier:notify")({ v: 1, event: "permission", message: "npm test" });
      await stays(() => !existsSync(debugLogPath), "no debug log is written", 100).catch(() => undefined);
      debugLogExisted = existsSync(debugLogPath);
    },
  );

  assert.equal(debugLogExisted, false);
});

test("the debug log moves aside at its limit, loses nothing to a window doing the same, and keeps three times its limit", async () => {
  const { debugLog: writeDebugLine } = await import("../notifier-config.ts");
  const home = temporarySync("notifier-debug-");
  const previous = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  const LIMIT = 5 * 1024 * 1024;
  try {
    const folder = join(home, "agent", "pi-lot-pack");
    mkdirSync(folder, { recursive: true });
    const log = join(folder, "notifier.debug.log");
    const old = () => readdirSync(folder).filter((name) => name.startsWith("notifier.debug.log.old-"));
    for (let round = 1; round <= 4; round++) {
      writeFileSync(log, "x".repeat(LIMIT));
      writeDebugLine({ debug: true }, `after limit ${round}`);
      assert.match(readFileSync(log, "utf8"), new RegExp(`after limit ${round}\\n$`));
      assert.equal(old().length, Math.min(round, 3));
    }
  } finally {
    process.env.HOME = previous;
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("two windows that move the log aside in the same millisecond keep both files", async (t) => {
  const { debugLog: writeDebugLine } = await import("../notifier-config.ts");
  const home = temporarySync("notifier-debug-");
  const previous = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const pid = Object.getOwnPropertyDescriptor(process, "pid");
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
  try {
    const folder = join(home, "agent", "pi-lot-pack");
    mkdirSync(folder, { recursive: true });
    const log = join(folder, "notifier.debug.log");
    for (const [window, id] of [["first", 100], ["second", 200]]) {
      Object.defineProperty(process, "pid", { ...pid, value: id });
      writeFileSync(log, window.repeat(1100 * 1024));
      writeDebugLine({ debug: true }, "next");
    }
    const moved = readdirSync(folder).filter((name) => name.includes(".old-")).map((name) => readFileSync(join(folder, name), "utf8").slice(0, 5)).sort();
    assert.deepEqual(moved, ["first", "secon"]);
  } finally {
    t.mock.timers.reset();
    Object.defineProperty(process, "pid", pid);
    process.env.HOME = previous;
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("the first sound that plays on this computer is explained once, when Pi finishes: which event it means, and where the others are heard", async () => {
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook" }, async (_eventHandlers, piHandlers, home) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    const played = () => (existsSync(join(home, "sounds.log")) ? readFileSync(join(home, "sounds.log"), "utf8").trim().split("\n").length : 0);
    // A question's dialog may cover the chat: its sound is not the one explained.
    piHandlers.get("ui_prompt_start")({}, { isIdle: () => false });
    await until(() => played() === 1, "the question's sound");
    await stays(() => notices.length === 0, "nothing is said for a question's sound");
    const settled = () => { piHandlers.get("agent_start")({}); piHandlers.get("agent_end")({}); piHandlers.get("agent_settled")({ aborted: false }); };
    settled();
    await until(() => notices.length === 1, "the first sound explained");
    assert.deepEqual(notices, ["Kalimba plays when Pi finishes. To hear the sound of each event or change it, open /notifier."]);
    assert.equal(JSON.parse(readFileSync(join(home, "agent", "pi-lot-pack", "notifier-local.json"), "utf8")).soundExplained, true);
    settled();
    await until(() => played() === 3, "the next sound");
    await stays(() => notices.length === 1, "it is explained once");
  });
});

test("when Pi stops because of an error first, its sound is the one explained", async () => {
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook" }, async (_eventHandlers, piHandlers, home) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    piHandlers.get("agent_start")({});
    piHandlers.get("agent_end")({ messages: [{ role: "assistant", stopReason: "error", errorMessage: "overloaded" }] });
    piHandlers.get("agent_settled")({ aborted: false });
    await until(() => notices.length === 1, "the error's sound explained");
    assert.deepEqual(notices, ["Sad trombone plays when Pi stops because of an error. To hear the sound of each event or change it, open /notifier."]);
  });
});

test("a session without a UI explains nothing and records nothing: the next session with one still explains the first sound", async () => {
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook" }, async (_eventHandlers, piHandlers, home) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    const settled = () => { piHandlers.get("agent_start")({}); piHandlers.get("agent_end")({}); piHandlers.get("agent_settled")({ aborted: false }); };
    // A session without a UI sends nothing, so it plays here through a watched start whose UI cannot show a notice.
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: {} });
    settled();
    await until(() => existsSync(join(home, "sounds.log")), "the sound");
    await stays(() => !existsSync(join(home, "agent", "pi-lot-pack", "notifier-local.json")), "nothing is recorded where nobody is told");
    // A notice that fails to show is not recorded as said either.
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: () => { throw new Error("the window closed"); } } });
    settled();
    await until(() => readFileSync(join(home, "sounds.log"), "utf8").trim().split("\n").length === 2, "the second sound");
    await stays(() => !existsSync(join(home, "agent", "pi-lot-pack", "notifier-local.json")), "a notice not shown is not recorded");
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    settled();
    await until(() => notices.length === 1, "the next session with a UI explains it");
    // Its sound is written before the folder goes: a player still writing would keep the folder from being removed.
    await until(() => readFileSync(join(home, "sounds.log"), "utf8").trim().split("\n").length === 3, "the third sound");
  });
});

test("a sound that cannot play is not explained, and a computer where one was explained is not told again", async () => {
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/missing" }, async (_eventHandlers, piHandlers, home) => {
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    const settled = () => { piHandlers.get("agent_start")({}); piHandlers.get("agent_end")({}); piHandlers.get("agent_settled")({ aborted: false }); };
    settled();
    // The next sound plays only once the one before has come to an end: by then that one was told, or not.
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    writeFileSync(join(home, "agent", "pi-lot-pack", "notifier.json"), JSON.stringify({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook", events: { complete: { tone: "bloom" } } }));
    settled();
    await until(() => notices.length === 1, "the sound that played explained");
    assert.deepEqual(notices, ["Synth pad plays when Pi finishes. To hear the sound of each event or change it, open /notifier."]);
  });
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook" }, async (_eventHandlers, piHandlers, home) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    writeFileSync(join(home, "agent", "pi-lot-pack", "notifier-local.json"), JSON.stringify({ v: 1, soundExplained: true }));
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    piHandlers.get("agent_start")({}); piHandlers.get("agent_end")({}); piHandlers.get("agent_settled")({ aborted: false });
    await until(() => existsSync(join(home, "sounds.log")), "the sound");
    await stays(() => notices.length === 0, "a computer told before is not told again");
  });
});

test("the sound explained is the one that the player was given, when the chosen one is gone", async () => {
  await withNotifier({ enabled: true, notification: false, bell: false, soundCommand: "$HOME/bin/sound-hook", events: { error: { tone: "imported:gone" } } }, async (_eventHandlers, piHandlers, home) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/sounds.log"\n', "utf8");
    chmodSync(join(home, "bin", "sound-hook"), 0o755);
    const notices = [];
    piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
    piHandlers.get("agent_start")({});
    piHandlers.get("agent_end")({ messages: [{ role: "assistant", stopReason: "error", errorMessage: "x" }] });
    piHandlers.get("agent_settled")({ aborted: false });
    await until(() => notices.length === 1, "the sound explained");
    assert.match(notices[0], /^Sad trombone plays when /);
    await until(() => existsSync(join(home, "sounds.log")) && readFileSync(join(home, "sounds.log"), "utf8").endsWith("/trombone.wav\n"), "the sound");
  });
});

// Ghostty says when another app is in front: what Pi sends then is held back as the settings say, and only then.
test("in Ghostty a sound or a desktop notification is held back while Pi is in front, each as its setting says; the report is not typed", async (t) => {
  const { EventEmitter } = await import("node:events");
  const input = new EventEmitter();
  const written = [];
  /** What the entry asked to be done when the process ends. */
  const exits = new Set();
  const write = process.stdout.write.bind(process.stdout);
  // A desktop notification through Ghostty is written where Pi writes.
  t.mock.method(process.stdout, "write", (text, ...rest) => {
    if (typeof text === "string" && (text.startsWith("\u001b]777;") || text === "\u0007")) { written.push(text); return true; }
    return write(text, ...rest);
  });
  const terminal = process.env.TERM_PROGRAM;
  t.after(() => { if (terminal === undefined) delete process.env.TERM_PROGRAM; else process.env.TERM_PROGRAM = terminal; });
  await withNotifier(
    {
      enabled: true,
      sound: true,
      notification: true,
      bell: false,
      notificationSystem: "ghostty",
      soundCommand: "$HOME/bin/sound-hook",
      command: { enabled: true, path: "$HOME/bin/command-hook", args: [] },
      events: { complete: { sound: true, notification: true, bell: true, command: true } },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      writeFileSync(join(home, "bin", "sound-hook"), '#!/bin/sh\necho played >> "$HOME/sounds.log"\n', "utf8");
      chmodSync(join(home, "bin", "sound-hook"), 0o755);
      writeFileSync(join(home, "bin", "command-hook"), '#!/bin/sh\necho ran >> "$HOME/commands.log"\n', "utf8");
      chmodSync(join(home, "bin", "command-hook"), 0o755);
      const runs = () => (existsSync(join(home, "commands.log")) ? readFileSync(join(home, "commands.log"), "utf8").trim().split("\n").length : 0);
      const bells = () => written.filter((text) => text === "\u0007").length;
      const plays = () => (existsSync(join(home, "sounds.log")) ? readFileSync(join(home, "sounds.log"), "utf8").trim().split("\n").length : 0);
      const shown = () => written.filter((text) => text.startsWith("\u001b]777;notify;")).length;
      const finish = () => {
        piHandlers.get("agent_start")({});
        piHandlers.get("agent_end")({});
        piHandlers.get("agent_settled")({ aborted: false });
      };
      let typed;

      process.env.TERM_PROGRAM = "rex";
      piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { onTerminalInput: (handler) => { typed = handler; return () => undefined; } } });
      assert.deepEqual(written, [], "Rex is not asked: it does not say when another app is in front");
      assert.equal(input.listenerCount("data"), 0);

      // tmux in Ghostty is not asked either.
      process.env.TERM_PROGRAM = "ghostty";
      process.env.TMUX = "/tmp/tmux-501/default,1,0";
      piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: {} });
      delete process.env.TMUX;
      assert.deepEqual(written, [], "tmux is not asked");

      piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { onTerminalInput: (handler) => { typed = handler; return () => { typed = undefined; }; } } });
      assert.deepEqual(written, ["\u001b[?1004h"]);
      assert.deepEqual(typed("\u001b[I"), { consume: true });
      assert.deepEqual(typed("a\u001b[Ob"), { data: "ab" });
      assert.equal(typed("x"), undefined);

      // Before the terminal says anything, Pi counts as behind: nothing is held back.
      finish();
      await until(() => plays() === 1 && shown() === 1, "both sent before any report");

      input.emit("data", "\u001b[I");
      finish();
      await until(() => plays() === 2, "the sound plays in front: it is on by default");
      await stays(() => shown() === 1, "no desktop notification in front: it is off by default");
      await until(() => runs() === 2 && bells() === 2, "the bell and the command are never held back");

      input.emit("data", Buffer.from("\u001b[I\u001b[O"));
      finish();
      await until(() => plays() === 3 && shown() === 2, "behind, both are sent: the last report counts");

      // A report split between two parts of the input still counts.
      input.emit("data", "x\u001b[I\u001b");
      input.emit("data", "[O");
      finish();
      await until(() => plays() === 4 && shown() === 3, "behind again: the split report was read");

      // A report, then an Esc key pressed at once: the report counts, and the Esc does not hold it back.
      input.emit("data", "\u001b[I\u001b");
      input.emit("data", "j");
      finish();
      await until(() => plays() === 5, "in front: the sound plays");
      await stays(() => shown() === 3, "in front: no desktop notification");

      const config = JSON.parse(readFileSync(join(home, "agent", "pi-lot-pack", "notifier.json"), "utf8"));
      writeFileSync(join(home, "agent", "pi-lot-pack", "notifier.json"), JSON.stringify({ ...config, whenInFront: { sound: false, notification: true } }));
      input.emit("data", "\u001b[I");
      finish();
      await until(() => shown() === 4, "a desktop notification in front once it is set so");
      await stays(() => plays() === 5, "no sound in front once it is set so");

      assert.equal(written.filter((text) => text === "\u001b[?1004h").length, 7, "asked again at each start of Pi's work");
      piHandlers.get("session_shutdown")({ type: "session_shutdown" });
      assert.equal(written.at(-1), "\u001b[?1004l");
      assert.equal(input.listenerCount("data"), 0);
      assert.equal(typed, undefined);
      assert.equal(exits.size, 0, "nothing is left to do when the process ends");

      // A process that ends without its session ending (a crash) stops the reports too: the shell after it gets none.
      piHandlers.get("session_start")({ type: "session_start", reason: "startup" }, { hasUI: true, ui: {} });
      assert.equal(exits.size, 1);
      for (const end of exits) end();
      assert.equal(written.at(-1), "\u001b[?1004l");
      assert.equal(input.listenerCount("data"), 0);
    },
    {},
    { input: () => input, write: (text) => { written.push(text); }, atExit: (end) => { exits.add(end); return () => exits.delete(end); } },
  );
});
