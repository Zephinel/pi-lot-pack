// Every test process works in a Pi agent folder of its own, never the user's. Code that falls back to Pi's agent folder
// (`getAgentDir()`, which reads PI_CODING_AGENT_DIR first) then writes here: a test that forgets to pass a folder of its
// own, or a mutant that drops the one it was given, cannot reach the user's settings, log or rules. Loaded with
// `--import` by every test command and by Stryker; `test/own-agent-dir.test.mjs` fails where it is not.
import { temporarySync } from "./temporary.mjs";

process.env.PI_CODING_AGENT_DIR = temporarySync("agent-dir-");

// Nor the user's home folder: `os.homedir()` reads HOME, so code that opens or lists the home folder without being given
// one, here or in a package it uses, finds an empty folder of the process. A test that needs a home folder makes its own.
// USERPROFILE is the one it reads on Windows.
process.env.HOME = process.env.USERPROFILE = temporarySync("home-");

// Nor the network through Pi: Pi downloads a missing `fd` or `rg` when its find or grep tool runs, and refreshes model
// lists. Offline, it does neither, so a test that runs such a tool, or a mutant that lets one run, stays on the machine.
process.env.PI_OFFLINE = "1";

// Nor in the user's terminal: the notifier asks Ghostty for focus reports on the real input and output of the process,
// so a test run from Ghostty would read the test's own stdin and write to its output. A test sets a terminal itself.
delete process.env.TERM_PROGRAM;
delete process.env.TMUX;
