#!/bin/sh
# Local OMP BashTool integration check. No prompt, model request or real credentials.
set -eu
cd "$(dirname "$0")"
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/tsedr-omp.XXXXXX")
trap 'rm -rf "$sandbox"' EXIT
mkdir -p "$sandbox/extensions" "$sandbox/tests/tsedr"
cp ../../extensions/tsedr-runtime.ts "$sandbox/extensions/"
cp omp-probe.ts omp-background-probe.ts omp-manifest-probe.ts omp-output-probe.ts omp-inspection-probe.ts "$sandbox/tests/tsedr/"
mkdir "$sandbox/profile"
cp ../../PI-CORE-MANIFEST.md "$sandbox/profile/"
cd "$sandbox"
mkdir 'sub dir'
cat > child.cjs <<'JS'
process.on("SIGTERM", () => {});
require("node:fs").writeFileSync(process.argv[2], String(process.pid));
setTimeout(() => process.exit(0), 18000);
JS
trial=
case "${1:-foreground}" in
  foreground) probe=omp-probe; report=report ;;
  benchmark)
    probe=omp-background-probe; report=background-report
    case "$2" in off|observe|enforce) trial=$2 ;; *) exit 2 ;; esac ;;
  background) probe=omp-background-probe; report=background-report ;;
  manifest) probe=omp-manifest-probe; report=manifest-report ;;
  inspection) probe=omp-inspection-probe; report=inspection-report ;;
  output) probe=omp-output-probe; report=output-report ;;
  *) exit 2 ;;
esac
env -i HOME="$PWD" PATH="$PATH" PI_CODING_AGENT_DIR="$PWD/profile" OPENAI_API_KEY=offline-fixture TSEDR_FIXTURE=1 TSEDR_TRIAL="$trial" \
  omp --allow-home --mode rpc --model openai/gpt-4o --offline --no-session --no-skills \
  --no-lsp --no-rules --no-context-files --no-title --tools bash -e "$PWD/tests/tsedr/$probe.ts" \
  </dev/null >omp.log 2>&1 || { tail -c 900 omp.log; exit 1; }
test -f "$report" || { tail -c 1600 omp.log; exit 1; }
cat "$report"
grep -qx PASS "$report"
