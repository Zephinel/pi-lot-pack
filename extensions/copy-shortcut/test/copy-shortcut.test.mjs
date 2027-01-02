import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { endsAfter, mockedNow, nextTurn, settled, stays, until } from "../../../test/support/time.mjs";

// The extension reads Pi's agent folder when it loads, and each test file runs in its own process. The agent folder is
// not under the home folder, as when `PI_CODING_AGENT_DIR` is set: the files must follow it.
const home = temporarySync("copy-shortcut-home-");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
const { default: copyShortcutExtension } = await import("../index.ts");
const { copyToClipboard } = await import("../../shared/clipboard.ts");

function createCopyHarness() {
  const tmp = temporarySync("copy-shortcut-test-");
  const clipboardPath = join(tmp, "clipboard.txt");
  const pbcopyPath = join(tmp, "pbcopy");
  writeFileSync(
    pbcopyPath,
    `#!/bin/sh
cat > "${clipboardPath}"
`,
    "utf8",
  );
  chmodSync(pbcopyPath, 0o755);

  const oldPath = process.env.PATH;
  process.env.PATH = `${tmp}:${oldPath ?? ""}`;

  return {
    notifications: [],
    readClipboard() {
      return readFileSync(clipboardPath, "utf8");
    },
    async copy(entries, { shutdownImmediately = false } = {}) {
      let registered;
      let shutdown;
      copyShortcutExtension({
        on(event, handler) { if (event === "session_shutdown") shutdown = handler; },
        registerShortcut(shortcut, options) {
          registered = { shortcut, ...options };
        },
      });

      assert.ok(registered, "shortcut should be registered");
      const running = registered.handler({
        sessionManager: {
          getBranch: () => entries,
        },
        ui: {
          notify: (message, type) => {
            this.notifications.push({ message, type });
          },
        },
      });
      if (shutdownImmediately) await shutdown();
      await running;
    },
    cleanup() {
      process.env.PATH = oldPath;
    },
  };
}

// The clipboard program failing says the message was not copied, and no reason that was not
// checked (it was said to be "not available" whatever the failure was).
test("a clipboard program that fails says the message was not copied, without a guessed reason", async () => {
  const harness = createCopyHarness();
  try {
    writeFileSync(join(process.env.PATH.split(":")[0], "pbcopy"), "#!/bin/sh\nexit 3\n", "utf8");
    // Too long for the terminal's own clipboard (OSC 52), so nothing else copies it.
    await harness.copy([{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "x".repeat(200_000) }] } }]);
    assert.deepEqual(harness.notifications, [{ message: "Pi's last message was not copied to the clipboard.", type: "warning" }]);
  } finally {
    harness.cleanup();
  }
});

test("over SSH, a message that only the remote computer's clipboard took is not said to be copied here", async () => {
  const harness = createCopyHarness();
  const before = process.env.SSH_CONNECTION;
  process.env.SSH_CONNECTION = "fixture";
  try {
    await harness.copy([{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "x".repeat(80_000) }] } }]);
    assert.deepEqual(harness.notifications, [{ message: "Copied on the remote computer only. The message is too long for this terminal's clipboard.", type: "warning" }]);
    assert.equal(harness.readClipboard().length, 80_000);
  } finally {
    if (before === undefined) delete process.env.SSH_CONNECTION; else process.env.SSH_CONNECTION = before;
    harness.cleanup();
  }
});

test("copies the latest assistant text before falling back to tool-call content", async () => {
  const harness = createCopyHarness();
  try {
    await harness.copy([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "text",
              text: "| # | Requirement | Status |\n|---|---|---|\n| 1 | text wins | yes |",
            },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "thinking",
              thinking: "I will call a tool.",
            },
            {
              type: "toolCall",
              name: "subagent",
              arguments: { task: "review" },
            },
          ],
        },
      },
    ]);

    assert.equal(
      harness.readClipboard(),
      "| # | Requirement | Status |\n|---|---|---|\n| 1 | text wins | yes |",
    );
    assert.deepEqual(harness.notifications, [
      { message: "Copied Pi's last message to the clipboard.", type: "info" },
    ]);
  } finally {
    harness.cleanup();
  }
});

test("falls back to structured assistant content when no assistant text exists", async () => {
  const harness = createCopyHarness();
  try {
    await harness.copy([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "thinking",
              thinking: "I will call a tool.",
            },
            {
              type: "toolCall",
              name: "subagent",
              arguments: { task: "review" },
            },
          ],
        },
      },
    ]);

    assert.equal(
      harness.readClipboard(),
      'I will call a tool.\n[Tool: subagent {"task":"review"}]',
    );
    assert.deepEqual(harness.notifications, [
      { message: "Copied Pi's last message to the clipboard.", type: "info" },
    ]);
  } finally {
    harness.cleanup();
  }
});

test("registered clipboard shutdown settles cancellation without launching queued work or publishing a late notification", async () => {
  const harness = createCopyHarness();
  try {
    await harness.copy([{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "cancelled copy" }] } }],
      { shutdownImmediately: true });
    assert.deepEqual(harness.notifications, []);
    assert.throws(() => harness.readClipboard(), { code: "ENOENT" });
  } finally { harness.cleanup(); }
});


// It ends on the next turn of the event loop; `held`: when the test says so (`calls[n].finish()`), or never.
function clipboardBackend({ code = 0, error, pipeError = false, held = false } = {}) {
  const calls = [];
  const spawn = (name, args) => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdin.resume();
    const record = { name, args, text: "", killed: false }; calls.push(record);
    child.stdin.on("data", bytes => record.text += bytes.toString());
    record.finish = () => { if (error) child.emit("error", new Error(error)); child.emit("close", code); };
    const takeBack = held ? undefined : nextTurn(record.finish);
    child.kill = () => { record.killed = true; takeBack?.(); nextTurn(() => child.emit("close", null)); return true; };
    if (pipeError) queueMicrotask(() => child.stdin.emit("error", new Error("EPIPE")));
    return child;
  };
  return { calls, spawn };
}

// The backend ends when the test says so: with a backend that ended after 35 ms and a 1 ms timer counted meanwhile, a
// slow start let both fall due at once, and one tick was counted (seen on a slow machine).
test("clipboard waits for backend completion while the event loop runs", async () => {
  const backend = clipboardBackend({ held: true }); let done = false;
  const copy = copyToClipboard("exact text", { platform: "darwin", env: {}, spawn: backend.spawn }).then(() => done = true);
  // The event loop runs, timers and all, and the copy still waits.
  await stays(() => !done, "the copy waits for the backend", 20);
  backend.calls[0].finish();
  await copy; assert.equal(backend.calls[0].text, "exact text");
});

test("Wayland copy completes when wl-copy hands off clipboard ownership, without waiting for a future selection change", async (t) => {
  const normal = clipboardBackend();
  const foreground = clipboardBackend({ held: true });
  // The limit is the test's: no time passes, so only the hand-off can end the copy, however slow the machine.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  await copyToClipboard("Wayland fixture", { platform: "linux", env: { WAYLAND_DISPLAY: "fixture" }, timeoutMs: 25, now: mockedNow(),
    spawn: (name, args) => args.includes("--foreground") ? foreground.spawn(name, args) : normal.spawn(name, args),
    output: { write() { throw new Error("Native handoff should complete without fallback"); } } });
  assert.equal(normal.calls.length, 1);
  assert.equal(normal.calls[0].name, "wl-copy");
  assert.equal(normal.calls[0].text, "Wayland fixture");
  assert.equal(normal.calls[0].killed, false);
  assert.equal(foreground.calls.length, 0);
});

test("a copy says where the text is: over SSH, in the terminal the user sits at or only on the remote computer, and why", async () => {
  const remote = { SSH_CONNECTION: "fixture" };
  const taken = []; const output = { write(bytes, callback) { taken.push(bytes); nextTurn(() => callback()); return true; } };
  const refused = { write(_bytes, callback) { nextTurn(() => callback(new Error("EIO"))); return true; } };
  const copy = (text, env, into, backend = {}) => copyToClipboard(text, { platform: "darwin", env, spawn: clipboardBackend(backend).spawn, output: into });
  assert.deepEqual(await copy("text", {}, refused), { where: "here" }, "the computer's own clipboard");
  assert.deepEqual(await copy("text", remote, output), { where: "here" });
  assert.deepEqual(await copy("text", remote, output, { code: 1 }), { where: "here" }, "no clipboard program there");
  assert.equal(taken.length, 2);
  assert.deepEqual(await copy("x".repeat(75_001), remote, output), { where: "remote-only", why: "too-long" });
  assert.deepEqual(await copy("text", remote, refused), { where: "remote-only", why: "failed" });
  assert.deepEqual(await copy("x".repeat(75_000), remote, output), { where: "here" }, "the longest that is sent");
  await assert.rejects(copy("text", remote, refused, { code: 1 }), /failed/);
});

// The limit is counted by the clock the copy is given, across backends (code that read the real
// clock passed every other test on an idle machine). The clock moves with no timer due; the next backend gets what is left.
test("the clipboard's time limit is counted by the clock it is given, not by the real one", async (t) => {
  const backend = clipboardBackend({ held: true, code: 1 });
  let at = 1000;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const copy = copyToClipboard("text", { platform: "linux", env: { DISPLAY: ":fixture" }, spawn: backend.spawn, timeoutMs: 25, now: () => at,
    output: { write() { throw new Error("no terminal here"); } } }).then(() => "copied", (error) => error.message);
  await until(() => backend.calls.length === 1, "the first backend");
  at += 20;
  backend.calls[0].finish();
  await until(() => backend.calls.length === 2, "the second backend");
  t.mock.timers.tick(4);
  await settled();
  assert.equal(backend.calls[1].killed, false, "5 ms were left by the clock it was given");
  t.mock.timers.tick(1);
  await settled();
  assert.equal(backend.calls[1].killed, true, "stopped when they were used");
  assert.match(await copy, /failed/);
});

test("clipboard fallback, failure, EPIPE, shared timeout and cancellation settle honestly", async (t) => {
  for (const config of [{ code: 1 }, { error: "ENOENT" }, { pipeError: true }]) {
    const backend = clipboardBackend(config); let outputs = 0;
    await copyToClipboard("text", { platform: "darwin", env: {}, spawn: backend.spawn,
      output: { write(_bytes, callback) { outputs++; nextTurn(() => callback()); return true; } } });
    assert.equal(outputs, 1);
  }
  // A backend that never ends. The time is the test's: the copy goes on one millisecond before its limit and fails at it.
  const slow = clipboardBackend({ held: true });
  // Its clock too: the limit read the real one, so on a busy machine the copy ended before the test moved its timers.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  await assert.rejects(endsAfter(t, 25, copyToClipboard("text", { platform: "linux", env: { DISPLAY: ":fixture" }, spawn: slow.spawn, timeoutMs: 25, now: mockedNow() }), "the copy"), /failed/);
  t.mock.timers.reset();
  assert.equal(slow.calls.length, 1); assert.equal(slow.calls[0].killed, true);
  const cancelled = clipboardBackend({ held: true }); const controller = new AbortController();
  const pending = copyToClipboard("text", { platform: "darwin", env: {}, spawn: cancelled.spawn, signal: controller.signal });
  controller.abort(); await assert.rejects(pending, /cancelled/); assert.equal(cancelled.calls[0].killed, true);
  await assert.rejects(copyToClipboard("x".repeat(100000), { platform: "linux", env: {} }), /failed/);
});
