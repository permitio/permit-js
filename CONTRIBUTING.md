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

Changes to GitHub Actions should also pass the workflow checks. They need Bash and jq, and never
call Slack.

```sh
pnpm exec oxfmt --check .github/scripts
pnpm exec tsc -p .github/scripts
node --test .github/scripts/*.test.mjs .github/scripts/*.test.ts
```

## Slack messages

The [`slack-notify`](https://github.com/permitio/actions/tree/main/slack-notify) action words
and posts the Slack messages of three workflows:

- `security.yml` posts the weekly scan to the security channel when it has something to report.
  A clean scan posts nothing.
- `js_sdk_publish.yaml` posts each release or failed release to the R&D channel.
- `ci.yml` posts a run on `main` that did not pass to the R&D channel.

To change a message, edit the `config` of its step. The README of the action lists the options.
With `dry-run: true` the action posts nothing, sets the message as its output `payload`, and fails
if the configuration is wrong. The run logs of this repository are public, so do not print the
message of the security scan.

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
