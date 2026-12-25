#!/usr/bin/env bash
set -euo pipefail

# The version is committed and reviewed. A release has to name it, and CI never changes it.
node .github/scripts/npm-dist-tag.mjs

pnpm run test --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/tests.json"
jq -e '.numPassedTests > 0 and .numPassedTests == .numTotalTests and .success' \
  "$RUNNER_TEMP/tests.json"
pnpm run build
export PERMIT_JS_ARCHIVE="$RUNNER_TEMP/permit-js.tgz"
pnpm pack --ignore-scripts --out "$PERMIT_JS_ARCHIVE"
pnpm run test:consumer
pnpm sbom --prod --sbom-format cyclonedx --out "$RUNNER_TEMP/sbom.json"
# The inventory is empty only when the package has no runtime dependencies.
jq -e --slurpfile package package.json '(.components | arrays | length > 0) ==
  ($package[0].dependencies // {} | length > 0)' "$RUNNER_TEMP/sbom.json"

cd "$RUNNER_TEMP"
printf 'archive=%s\n' "$(sha256sum permit-js.tgz | cut -d' ' -f1)" >>"$GITHUB_OUTPUT"
printf 'sbom=%s\n' "$(sha256sum sbom.json | cut -d' ' -f1)" >>"$GITHUB_OUTPUT"
