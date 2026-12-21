#!/usr/bin/env bash
set -euo pipefail

# A GitHub Release supplies the package version. Never commit or tag from CI.
if [[ $GITHUB_EVENT_NAME == release ]]; then
  if [[ ! $RELEASE_TAG =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ||
    $PRERELEASE != false ]]; then
    echo '::error::Only stable x.y.z releases can be published to latest.' >&2
    exit 1
  fi
  npm pkg set "version=$RELEASE_TAG"
fi

pnpm run test --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/tests.json"
jq -e '.numPassedTests > 0 and .numPassedTests == .numTotalTests and .success' \
  "$RUNNER_TEMP/tests.json"
pnpm run build
export PERMIT_JS_ARCHIVE="$RUNNER_TEMP/permit-js.tgz"
pnpm pack --ignore-scripts --out "$PERMIT_JS_ARCHIVE"
pnpm run test:consumer
pnpm sbom --prod --sbom-format cyclonedx --out "$RUNNER_TEMP/sbom.json"
jq -e '.components | length > 0' "$RUNNER_TEMP/sbom.json"

if [[ $GITHUB_EVENT_NAME == release ]]; then
  cd "$RUNNER_TEMP"
  printf 'archive=%s\n' "$(sha256sum permit-js.tgz | cut -d' ' -f1)" >>"$GITHUB_OUTPUT"
  printf 'sbom=%s\n' "$(sha256sum sbom.json | cut -d' ' -f1)" >>"$GITHUB_OUTPUT"
fi
