#!/usr/bin/env bash
# Used by action.yml. All inputs arrive as environment variables, never interpolated into code.
set -uo pipefail

out="${OSA_OUT:-opensite-audit-report}"
mkdir -p "$out"
args=(audit "$OSA_URL" --no-history --no-color --json "$out/report.json" --html "$out/report.html" --markdown "$out/report.md")
[ -n "${OSA_CATEGORIES:-}" ] && args+=(--categories "$OSA_CATEGORIES")
[ -n "${OSA_FAIL_ON:-}" ] && args+=(--fail-on "$OSA_FAIL_ON")
[ -n "${OSA_MIN_SCORE:-}" ] && args+=(--min-score "$OSA_MIN_SCORE")
[ -n "${OSA_LIGHTHOUSE:-}" ] && args+=(--lighthouse "$OSA_LIGHTHOUSE")
[ -n "${OSA_FORM_FACTOR:-}" ] && args+=(--form-factor "$OSA_FORM_FACTOR")
[ -n "${OSA_CONFIG:-}" ] && args+=(--config "$OSA_CONFIG")
[ "${OSA_PUBLIC_ONLY:-true}" = "true" ] && args+=(--public-only)

node "$OSA_ACTION_PATH/dist/cli/index.js" "${args[@]}"
code=$?

score=""
if [ -f "$out/report.json" ]; then
  score=$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(r.overallScore==null?"":String(r.overallScore))' "$out/report.json")
fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "exit-code=$code"
    echo "overall-score=$score"
    echo "report-dir=$out"
  } >> "$GITHUB_OUTPUT"
fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -f "$out/report.md" ]; then
  cat "$out/report.md" >> "$GITHUB_STEP_SUMMARY"
fi
exit "$code"
