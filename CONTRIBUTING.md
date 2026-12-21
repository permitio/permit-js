# Contributing

Read our [code of conduct](CODE_OF_CONDUCT.md) and use the
[private reporting process](SECURITY.md) for security issues.

## Set up a checkout

Use Node.js from `.nvmrc` and pnpm from the `packageManager` field in `package.json`.
Run these commands at the repository root. The first run downloads dependencies and hooks.

```sh
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec prek install
pnpm exec prek run --all-files
```

## Run checks

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm test:consumer
```

Use `pnpm format` to apply formatting. Write a regression test for a bug and check that it fails
without the fix. Keep tests local with fake users and mocked network calls. Preserve both the
ES module and CommonJS entry points, including their TypeScript declarations.

Changes to GitHub Actions should also pass the workflow checks. The notification tests exercise
the same scripts as CI with a fake webhook. The fallback tests use Bash and jq.

```sh
pnpm exec oxfmt --check .github/scripts
pnpm exec tsc -p .github/scripts
node --test .github/scripts/*.test.mjs .github/scripts/*.test.ts
node .github/scripts/slack-previews.ts
```

The preview command prints Block Kit Builder links and writes local examples to
`.github/scripts/slack-previews/`. Keep those files out of commits.

## Submit changes

Open a pull request against `main` with the behavior change, the checks you ran and any upgrade
steps users need. Give credit to contributors whose changes you incorporated.

## Releases

Only maintainers publish releases. A merge into `main` does not publish a package. Publishing a
GitHub release with a stable `x.y.z` tag starts the
[npm workflow](.github/workflows/js_sdk_publish.yaml).
It tests the candidate and publishes the archive using npm Trusted Publishing. The workflow
compares the npm download with the tested archive. If verification fails after upload, check
the published version before retrying. A rerun verifies an identical existing archive and
rejects a conflicting one.
