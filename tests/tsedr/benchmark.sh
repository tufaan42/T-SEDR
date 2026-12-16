#!/bin/sh
# Emits JSON Lines. Check the exit status before using the results.
set -eu
cd "$(dirname "$0")"
watchdog=$(command -v gtimeout || command -v timeout)
"$watchdog" -k 5s 240s node benchmark.mjs
for round in 1 2; do
  modes="off observe enforce"
  if [ "$round" = 2 ]; then modes="enforce observe off"; fi
  for mode in $modes; do
    result=$("$watchdog" -k 3s 45s sh omp-smoke.sh benchmark "$mode") || {
      printf '%s\n' "$result" >&2
      exit 1
    }
    printf '%s\n' "$result" | node -e '
      const [line, pass] = require("fs").readFileSync(0, "utf8").trim().split("\n");
      const trial = JSON.parse(line);
      if (pass !== "PASS" || trial.mode !== process.argv[2]) process.exit(1);
      console.log(JSON.stringify({...trial, round: Number(process.argv[1])}));
    ' "$round" "$mode"
  done
done
