#!/usr/bin/env bash
set -euo pipefail

# Keep PR titles and other free text out of Actions outputs.
if ! prs=$(gh api --paginate --slurp \
  "repos/${GITHUB_REPOSITORY:?}/pulls?state=open&per_page=100"); then
  echo "::error::GitHub could not list pull requests for the security report." >&2
  exit 1
fi

jq -er '
  if type != "array" or length == 0 or any(.[]; type != "array")
  then error("Expected at least one page of pull requests") else . end
  | [.[][] | select(.user.login == "dependabot[bot]") | .created_at | fromdateiso8601]
  | (if length > 0 then ((now - min) / 86400 | floor) else "" end) as $age
  | "open=\(length)\noldest_days=\($age)"
' <<<"${prs}" >>"${GITHUB_OUTPUT:?}"
