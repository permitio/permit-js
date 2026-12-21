#!/usr/bin/env bash
set -euo pipefail

if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  echo "::error::Full Git history is required for the weekly secret scan." >&2
  exit 2
fi
git rev-parse --verify HEAD >/dev/null

report="${RUNNER_TEMP:?}/gitleaks.sarif"
log="$RUNNER_TEMP/gitleaks.log"
"$RUNNER_TEMP/gitleaks" git --config .gitleaks.toml --redact --no-banner --exit-code 0 \
  --log-opts="--all" --report-format sarif --report-path "$report" 2>&1 | tee "$log"
# Gitleaks may exit successfully when Git reports a read error.
if grep -q "stderr is not empty" "$log"; then
  echo "::error::Git failed during the weekly history scan." >&2
  exit 2
fi
count=$(jq -e '
  select(.runs | type == "array" and length > 0)
  | select(all(.runs[]; .results | type == "array"))
  | [.runs[].results[]] | length
' "$report")
echo "findings=$count" >>"${GITHUB_OUTPUT:?}"
