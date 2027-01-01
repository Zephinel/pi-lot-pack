// What the tests of messages that others changed share: such messages, a window on Pi's own session manager in memory, and a
// model for Approve for me. `ran` is told of every time that somebody's code in a message runs.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { SENDS } from "../../../src/permissions/delegate/state.ts";
import { collecting } from "./diagnostics.mjs";
import { startPi } from "./fake-pi.mjs";

export const TUI = { mode: "tui", diagnostics: { random: () => 0 } };
export const words = (text) => ({ type: "text", text });
export const picture = (data) => ({ type: "image", data, mimeType: "image/png" });

export const gives = (one, name, ran, value = one[name]) => Object.defineProperty(one, name, { get: () => { ran(); return value; }, enumerable: true, configurable: true });
export const fails = (one, name, ran) => Object.defineProperty(one, name, { get: () => { ran(); throw new Error("no longer"); }, enumerable: true, configurable: true });
export const watched = (one, ran) => new Proxy(one, Object.fromEntries(["get", "has", "ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf"].map((name) => [name, (...asked) => { ran(); return Reflect[name](...asked); }])));

/** What Pi tells of a message, and then has in its session. A handler that fails is only told as an error, as in Pi. `change`: what stands in its place. */
export async function comes(pi, message, change = (one) => one) {
  const made = change({ timestamp: Date.now(), ...message });
  try { await pi.fire("message_start", { message: made }); } catch { /* as Pi's runner does */ }
  return pi.context.sessionManager.appendMessage(made);
}
export const sends = (pi, text, source = "interactive") => pi.fire("input", { source, text });
export const user = (text) => ({ role: "user", content: [words(text)] });
export async function says(pi, text, source) { await sends(pi, text, source); return comes(pi, user(text)); }
export const ends = async (pi, queued = false) => { pi.context.hasPendingMessages = () => queued; await pi.fire("agent_end", {}); await pi.fire("agent_settled", {}); };
/** `on`: whether diagnostics are. `settle: false`: they are still loading when the first messages come. */
export async function start({ on = true, settle = true, since, ...options } = {}) {
  const { box, pi: first } = await collecting({ on, ...(since === undefined ? {} : { since }) });
  await first.fire("session_shutdown", { reason: "quit" });
  return { box, pi: await startPi(box, { ...TUI, settle, sessionManager: SessionManager.inMemory(box.project), ...options }) };
}
/** All that is in a folder, whatever the files are. */
export const allOf = (folder) => readdirSync(folder, { recursive: true }).map((name) => join(folder, String(name))).filter((path) => statSync(path).isFile()).map((path) => readFileSync(path, "utf8")).join("\n");

/** A model for Approve for me, and what it was sent. `how`: it `approves`, it `refuses`, or it `fails` and the user is asked. */
export function answersYes(how = "approves") {
  const keys = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
  const sent = [];
  return {
    sent, setting: { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } },
    registry: {
      findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
      async classify(_model, { state }) { sent.push(structuredClone(state)); if (how === "fails") throw new Error("no answer"); return { provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(keys.map((key) => [key, { type: "bool", probability: how === "refuses" && key === "no_loss" ? 0.95 : 0.05 }])) }; },
    },
  };
}
