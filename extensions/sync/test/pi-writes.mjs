// Another process that has the session at argv[2] open in Pi's own SessionManager and adds messages until it is told to
// stop; it says when it has begun, and at the end the ids of what it added.
import { SessionManager } from "@earendil-works/pi-coding-agent";

import { tick } from "../../../test/support/time.mjs";

const session = SessionManager.open(process.argv[2]);
const ids = [];
let running = true;
process.once("message", () => { running = false; });
while (running) {
  ids.push(session.appendMessage({ role: "user", content: [{ type: "text", text: `w${ids.length}` }], timestamp: ids.length }));
  if (ids.length === 1) process.send("began");
  await tick();
}
process.send(ids, () => process.disconnect());
