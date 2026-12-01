#!/bin/bash
# Mutation testing in the background: detached from the terminal, at normal priority with 2 processes
# (`concurrency` in stryker.config.mjs); the Mac does not sleep while it runs (`caffeinate -i`). Not at background priority
# (`taskpolicy -b`): any busy process can take all of its time, the time limits of the run are passed, and a mutant
# stopped by its time limit counts as found by a test. When it ends, a macOS notification says how, and
# .stryker/last-result.txt keeps it. Arguments go to `stryker run` (such as `--mutate`).
#
#   npm run mutation:background         start
#   npm run mutation:status             how far it is
#   pkill -INT -f "stryker run"         stop; what is done is kept, and the next start goes on from there
set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p .stryker
if pgrep -f "stryker run" > /dev/null; then
  echo "A Stryker run is going already: npm run mutation:status" >&2
  exit 1
fi
log=.stryker/run.log
(
  caffeinate -i npx stryker run "$@" > "$log" 2>&1 < /dev/null
  code=$?
  # The summary row of Stryker's table: file | score | covered | killed | timed out | survived | no coverage | errors.
  row=$(grep -E "^All files" "$log" | tail -1)
  if [ "$code" -eq 0 ] && [ -n "$row" ]; then
    message=$(echo "$row" | awk -F'|' '{gsub(/ /, ""); score = ($2 == "n/a") ? "none" : $2 "%"; printf "Done: score %s, %s survived, %s not covered. Report: .stryker/report/mutation.html", score, $6, $7}')
  else
    message="Stopped before the end (exit $code). What was done is kept: npm run mutation:background goes on from there. Log: $log"
  fi
  echo "$(date '+%Y-%m-%d %H:%M') $message" > .stryker/last-result.txt
  osascript -e "display notification \"${message//\"/}\" with title \"Pi-lot Pack mutation test\"" > /dev/null 2>&1
) > /dev/null 2>&1 &
disown
echo "Started in the background. Progress: npm run mutation:status"
