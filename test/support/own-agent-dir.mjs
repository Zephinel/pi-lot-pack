// Every test process works in a Pi agent folder of its own, never the user's. Code that falls back to Pi's agent folder
// (`getAgentDir()`, which reads PI_CODING_AGENT_DIR first) then writes here: a test that forgets to pass a folder of its
// own, or a mutant that drops the one it was given, cannot reach the user's settings, log or rules. Loaded with
// `--import` by every test command and by Stryker; `test/own-agent-dir.test.mjs` fails where it is not.
import { temporarySync } from "./temporary.mjs";

process.env.PI_CODING_AGENT_DIR = temporarySync("agent-dir-");
