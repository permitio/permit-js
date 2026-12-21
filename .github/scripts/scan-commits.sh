#!/usr/bin/env bash
set -euo pipefail

if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  echo '::error::Secret scanning needs full history. Set fetch-depth to 0.' >&2
  exit 2
fi
for commit in "$SCAN_BASE" "$SCAN_HEAD"; do
  if ! [[ $commit =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "$commit^{commit}"; then
    echo '::error::Secret scan endpoints must both be available commits.' >&2
    exit 2
  fi
done
range="$SCAN_BASE..$SCAN_HEAD"
if [[ $(git rev-list --count "$range") == 0 ]]; then
  echo '::error::No commits found in the requested scan range.' >&2
  exit 2
fi

# A custom git format.pretty hides commit identifiers from Gitleaks.
log="$RUNNER_TEMP/gitleaks.log"
"$RUNNER_TEMP/gitleaks" git --redact --no-banner --log-opts="--format=medium $range" . \
  2>&1 | tee "$log"
# Gitleaks may log a Git failure without returning a failing status.
if grep -q 'stderr is not empty' "$log"; then
  echo '::error::Git failed during secret scanning. Check the commit range.' >&2
  exit 2
fi
