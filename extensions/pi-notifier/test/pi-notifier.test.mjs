import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { stays, until } from "../../../test/support/time.mjs";

import {
  recordPermissionDecision,
  shouldNotifyPermissionRequest,
} from "../permission-handler.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";

const notifierPath = "../index.ts";
const debugLog = () => undefined;

function predictionConfig() {
  return {
    permissionFallbackNotify: true,
    permissionRequestSource: "prediction",
  };
}

function uniqueSurface(name) {
  return `test-${name}-${Date.now()}-${Math.random()}`;
}

test("permission predictions are not suppressed by session decisions without a pattern", () => {
  const surface = uniqueSurface("missing-pattern");
  recordPermissionDecision({
    decision: {
      toolName: surface,
      toolSummary: "",
      surface,
      result: "allow",
      scope: "session",
    },
    debugLog,
  });

  assert.equal(
    shouldNotifyPermissionRequest({
      config: predictionConfig(),
      request: {
        toolName: surface,
        toolSummary: "next command",
        surface,
        value: "next command",
      },
      debugLog,
    }),
    true,
  );
});

test("permission predictions are not suppressed by denied session decisions", () => {
  const surface = uniqueSurface("denied");
  recordPermissionDecision({
    decision: {
      toolName: surface,
      toolSummary: "blocked command",
      surface,
      value: "blocked command",
      result: "deny",
      scope: "session",
    },
    debugLog,
  });

  assert.equal(
    shouldNotifyPermissionRequest({
      config: predictionConfig(),
      request: {
        toolName: surface,
        toolSummary: "blocked command",
        surface,
        value: "blocked command",
      },
      debugLog,
    }),
    true,
  );
});

test("permission predictions are suppressed by explicit session allow patterns", () => {
  const surface = uniqueSurface("allowed");
  recordPermissionDecision({
    decision: {
      toolName: surface,
      toolSummary: "/tmp/project/file.txt",
      surface,
      value: "/tmp/project/file.txt",
      matchedPattern: "/tmp/project/**",
      result: "allow",
      scope: "session",
    },
    debugLog,
  });

  assert.equal(
    shouldNotifyPermissionRequest({
      config: predictionConfig(),
      request: {
        toolName: surface,
        toolSummary: "/tmp/project/next.txt",
        surface,
        value: "/tmp/project/next.txt",
      },
      debugLog,
    }),
    false,
  );
});

test("permission predictions follow gotgenes wildcard config rules", () => {
  const home = temporarySync("pi-notifier-permission-config-");
  const configPath = join(home, "permissions.json");

  try {
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          permission: {
            "*": "ask",
            bash: {
              "*": "ask",
              "git status": "allow",
              "git push *": "ask",
              "rm -rf *": "deny",
            },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const config = {
      ...predictionConfig(),
      permissionConfigPath: configPath,
    };

    assert.equal(
      shouldNotifyPermissionRequest({
        config,
        request: {
          toolName: "bash",
          toolSummary: "git status",
          surface: "bash",
          value: "git status",
        },
        debugLog,
      }),
      false,
    );
    assert.equal(
      shouldNotifyPermissionRequest({
        config,
        request: {
          toolName: "bash",
          toolSummary: "rm -rf /tmp/example",
          surface: "bash",
          value: "rm -rf /tmp/example",
        },
        debugLog,
      }),
      false,
    );
    assert.equal(
      shouldNotifyPermissionRequest({
        config,
        request: {
          toolName: "bash",
          toolSummary: "git push origin main",
          surface: "bash",
          value: "git push origin main",
        },
        debugLog,
      }),
      true,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("permission predictions respect gotgenes wildcard session approvals", () => {
  const surface = uniqueSurface("wildcard-approval");
  recordPermissionDecision({
    decision: {
      toolName: surface,
      toolSummary: "git status",
      surface,
      value: "git status",
      matchedPattern: "git *",
      result: "allow",
      resolution: "user_approved_for_session",
    },
    debugLog,
  });

  assert.equal(
    shouldNotifyPermissionRequest({
      config: predictionConfig(),
      request: {
        toolName: surface,
        toolSummary: "git push origin main",
        surface,
        value: "git push origin main",
      },
      debugLog,
    }),
    false,
  );
});

async function withNotifier(config, callback, piOverrides = {}) {
  const previousHome = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const home = temporarySync("pi-notifier-test-");

  try {
    const configDir = join(home, "agent", "pi-lot-pack");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "pi-notifier.json"),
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
    });

    await callback(eventHandlers, piHandlers, home);
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    rmSync(home, { recursive: true, force: true });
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
        args: ["{event}", "{toolSummary}"],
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

      assert.equal(
        await waitForFile(join(home, "hook.out")),
        "complete|Ready for input",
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

      assert.match(
        await waitForFile(join(home, "sound.out")),
        /sounds\/kalimba\.wav$/,
      );
    },
  );
});

test("question notifications use nested input summaries", async () => {
  await withNotifier(
    {
      enabled: true,
      sound: false,
      notification: false,
      bell: false,
      command: {
        enabled: true,
        path: "$HOME/bin/question-hook",
        args: ["{event}", "{toolSummary}", "{message}"],
      },
      events: {
        question: {
          sound: false,
          notification: false,
          bell: false,
          command: true,
          message: "{toolSummary}",
        },
      },
    },
    async (_eventHandlers, piHandlers, home) => {
      mkdirSync(join(home, "bin"), { recursive: true });
      writeFileSync(
        join(home, "bin", "question-hook"),
        '#!/bin/sh\nprintf "%s|%s|%s" "$1" "$2" "$3" > "$HOME/question.out"\n',
        "utf8",
      );
      chmodSync(join(home, "bin", "question-hook"), 0o755);

      piHandlers.get("tool_call")({
        toolName: "ask_user_question",
        input: {
          question: "Which branch should I use?",
        },
      });

      assert.equal(
        await waitForFile(join(home, "question.out")),
        "question|Which branch should I use?|Which branch should I use?",
      );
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

      const timestamp = await waitForFile(join(home, "time.out"));
      assert.match(
        timestamp,
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/,
      );
      assert.equal(timestamp.endsWith("Z"), false);

      const debugOutput = await waitForFile(
        join(home, "agent", "pi-lot-pack", "pi-notifier.debug.log"),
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

test("registers the stable pi-notifier command names", async () => {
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

  assert.deepEqual(commandNames, ["pi-notifier"]);
});

test("pi-notifier command exposes completions, usage fallback, and working aliases", async () => {
  const commands = new Map();
  const notifications = [];

  await withNotifier(
    { enabled: true },
    async () => {
      const command = commands.get("pi-notifier");
      assert.equal(command.description, "Choose which notifications are sent, or turn them on or off");
      assert.equal(command.argumentHint, "status | enable | disable | toggle");

      const completions = command.getArgumentCompletions("");
      assert.deepEqual(
        completions.map((completion) => completion.value),
        ["status", "enable", "disable", "toggle"],
      );
      assert.match(
        completions.find((completion) => completion.value === "status").description,
        /enabled/i,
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
      assert.match(notifications.at(-1).message, /Usage: \/pi-notifier <command>/);
      assert.match(notifications.at(-1).message, /status - Show whether notifications are enabled/);

      await command.handler("disable", ctx);
      assert.match(notifications.at(-1).message, /disabled/);
      await command.handler("enable", ctx);
      assert.match(notifications.at(-1).message, /enabled/);
      await command.handler("toggle", ctx);
      assert.match(notifications.at(-1).message, /disabled/);
      await command.handler("status", ctx);
      assert.match(notifications.at(-1).message, /disabled/);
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

function permissionPayload(requestId, overrides = {}) {
  return {
    protocolVersion: 1,
    requestId,
    source: "tool_call",
    surface: "bash",
    value: "git status",
    message: "Allow bash?",
    ...overrides,
  };
}

function workflowPermissionPayload(toolCallId, overrides = {}) {
  return {
    protocolVersion: 1,
    type: "prompt",
    traceId: `trace-${toolCallId}`,
    toolCallId,
    toolName: "bash",
    operation: "execute",
    decision: "ask",
    finalAction: "prompt-required",
    reason: "command requires approval",
    scope: "request",
    paths: [],
    riskTags: [],
    strongPrompt: false,
    ...overrides,
  };
}

test("workflow-permission prompt notifies and decision is consumed without notifying", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers) => {
        const promptHandler = eventHandlers.get("workflow-permission:prompt");
        const decisionHandler = eventHandlers.get(
          "workflow-permission:decision",
        );
        assert.equal(typeof promptHandler, "function");
        assert.equal(typeof decisionHandler, "function");

        promptHandler(
          workflowPermissionPayload("workflow-req", {
            paths: [
              {
                rawPath: "/tmp/project/file.txt",
                normalizedPath: "/tmp/project/file.txt",
              },
            ],
          }),
        );
        decisionHandler(
          workflowPermissionPayload("workflow-req", {
            type: "decision",
            finalAction: "prompted-denied",
            allowsToolCall: false,
            promptOutcome: { kind: "ordinary", action: "deny" },
          }),
        );
      },
    ),
  );

  assert.equal(bells, 1);
});

test("workflow and legacy prompt events dedupe across migration sources in either order", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers) => {
        const workflowHandler = eventHandlers.get(
          "workflow-permission:prompt",
        );
        const legacyHandler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof workflowHandler, "function");
        assert.equal(typeof legacyHandler, "function");

        workflowHandler(workflowPermissionPayload("workflow-first"));
        legacyHandler(permissionPayload("workflow-first"));

        legacyHandler(permissionPayload("legacy-first"));
        workflowHandler(workflowPermissionPayload("legacy-first"));
      },
    ),
  );

  assert.equal(bells, 2);
});

test("workflow and legacy prompt dedupe survives more than 200 requests in one session", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers) => {
        const workflowHandler = eventHandlers.get(
          "workflow-permission:prompt",
        );
        const legacyHandler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof workflowHandler, "function");
        assert.equal(typeof legacyHandler, "function");

        workflowHandler(workflowPermissionPayload("long-lived-request"));
        for (let index = 0; index < 200; index += 1) {
          workflowHandler(workflowPermissionPayload(`request-${index}`));
        }
        legacyHandler(permissionPayload("long-lived-request"));

        legacyHandler(permissionPayload("legacy-long-lived-request"));
        for (let index = 0; index < 200; index += 1) {
          legacyHandler(permissionPayload(`legacy-request-${index}`));
        }
        workflowHandler(
          workflowPermissionPayload("legacy-long-lived-request"),
        );
      },
    ),
  );

  assert.equal(bells, 402);
});

test("permission migration dedupe resets at Pi session boundaries", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers, piHandlers) => {
        const workflowHandler = eventHandlers.get(
          "workflow-permission:prompt",
        );
        const legacyHandler = eventHandlers.get("permissions:ui_prompt");
        const sessionStartHandler = piHandlers.get("session_start");
        const sessionShutdownHandler = piHandlers.get("session_shutdown");
        assert.equal(typeof workflowHandler, "function");
        assert.equal(typeof legacyHandler, "function");
        assert.equal(typeof sessionStartHandler, "function");
        assert.equal(typeof sessionShutdownHandler, "function");

        workflowHandler(workflowPermissionPayload("reused-at-start"));
        sessionStartHandler({});
        legacyHandler(permissionPayload("reused-at-start"));

        legacyHandler(permissionPayload("reused-at-shutdown"));
        sessionShutdownHandler({});
        workflowHandler(workflowPermissionPayload("reused-at-shutdown"));
      },
    ),
  );

  assert.equal(bells, 4);
});

test("permissions:ui_prompt dedupes by requestId without suppressing distinct prompts", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers) => {
        const handler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof handler, "function");

        handler(permissionPayload("req-1"));
        handler(permissionPayload("req-1"));
        handler(permissionPayload("req-2"));
      },
    ),
  );

  assert.equal(bells, 2);
});

test("permissions:ui_prompt notifies distinct prompts that share one requestId", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers) => {
        const handler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof handler, "function");

        handler(
          permissionPayload("read-call", {
            toolName: "read",
            surface: "external_directory",
            value: "/opt/homebrew/lib/node_modules/pkg/README.md",
            message: "Allow this external directory access?",
          }),
        );
        handler(
          permissionPayload("read-call", {
            toolName: "read",
            surface: "read",
            value: "/opt/homebrew/lib/node_modules/pkg/README.md",
            toolSummary: "/opt/homebrew/lib/node_modules/pkg/README.md",
            message: "Allow this call?",
          }),
        );
        handler(
          permissionPayload("read-call", {
            toolName: "read",
            surface: "read",
            value: "/opt/homebrew/lib/node_modules/pkg/README.md",
            toolSummary: "/opt/homebrew/lib/node_modules/pkg/README.md",
            message: "Allow this call?",
          }),
        );
      },
    ),
  );

  assert.equal(bells, 2);
});

test("nested event booleans and command args are normalized", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "event",
        command: {
          enabled: true,
          path: "true",
          args: ["{title}", 42, { bad: true }],
        },
        events: {
          permission: {
            sound: "false",
            notification: "false",
            bell: "true",
            command: true,
          },
        },
      },
      async (eventHandlers) => {
        const handler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof handler, "function");
        assert.doesNotThrow(() => handler(permissionPayload("nested-config")));
      },
    ),
  );

  assert.equal(bells, 1);
});

test("both mode dedupes prediction-first permission prompts", async () => {
  const bells = await countBells(() =>
    withNotifier(
      {
        enabled: true,
        sound: false,
        notification: false,
        bell: false,
        permissionRequestSource: "both",
        permissionFallbackNotify: true,
        events: {
          permission: {
            sound: false,
            notification: false,
            bell: true,
          },
        },
      },
      async (eventHandlers, piHandlers) => {
        const toolCallHandler = piHandlers.get("tool_call");
        const uiPromptHandler = eventHandlers.get("permissions:ui_prompt");
        assert.equal(typeof toolCallHandler, "function");
        assert.equal(typeof uiPromptHandler, "function");

        toolCallHandler({
          toolCallId: "both-req",
          toolName: "bash",
          command: "git status",
        });
        uiPromptHandler(permissionPayload("both-req"));
      },
    ),
  );

  assert.equal(bells, 1);
});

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
      permissionRequestSource: "event",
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
        "pi-notifier.debug.log",
      );
      const handler = eventHandlers.get("workflow-permission:prompt");
      handler(workflowPermissionPayload("debug-off-req"));
      await stays(() => !existsSync(debugLogPath), "no debug log is written", 100).catch(() => undefined);
      debugLogExisted = existsSync(debugLogPath);
    },
  );

  assert.equal(debugLogExisted, false);
});

test("the debug log moves aside at its limit, loses nothing to a window doing the same, and keeps three times its limit", async () => {
  const { debugLog: writeDebugLine } = await import("../notifier-config.ts");
  const home = temporarySync("pi-notifier-debug-");
  const previous = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  const LIMIT = 5 * 1024 * 1024;
  try {
    const folder = join(home, "agent", "pi-lot-pack");
    mkdirSync(folder, { recursive: true });
    const log = join(folder, "pi-notifier.debug.log");
    const old = () => readdirSync(folder).filter((name) => name.startsWith("pi-notifier.debug.log.old-"));
    for (let round = 1; round <= 4; round++) {
      writeFileSync(log, "x".repeat(LIMIT));
      writeDebugLine({ debug: true }, `after limit ${round}`);
      assert.match(readFileSync(log, "utf8"), new RegExp(`after limit ${round}\\n$`));
      assert.equal(old().length, Math.min(round, 3));
    }
  } finally {
    process.env.HOME = previous;
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    rmSync(home, { recursive: true, force: true });
  }
});

test("two windows that move the log aside in the same millisecond keep both files", async (t) => {
  const { debugLog: writeDebugLine } = await import("../notifier-config.ts");
  const home = temporarySync("pi-notifier-debug-");
  const previous = process.env.HOME;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const pid = Object.getOwnPropertyDescriptor(process, "pid");
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
  try {
    const folder = join(home, "agent", "pi-lot-pack");
    mkdirSync(folder, { recursive: true });
    const log = join(folder, "pi-notifier.debug.log");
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
    rmSync(home, { recursive: true, force: true });
  }
});
