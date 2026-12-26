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
pnpm exec playwright install --only-shell chromium firefox webkit
pnpm test:e2e
```

- `pnpm test` also compiles every sample in the README and the migration guide.
- `pnpm test:e2e` uses the built package in three browsers. [e2e/README.md](e2e/README.md) explains
  the tests.
- `api/index.d.ts` holds the public types of the last build. The consumer test fails when they
  change. If the change is intended, run `pnpm build` and `cp dist/index.d.ts api/index.d.ts`, and
  commit it.

For a change of `src`, run the mutation check too. It breaks the lines of `src` that are new since
`origin/main`, or since the commit you name, and fails when the tests notice less than 80% of that.
Git must track a new file.

```sh
pnpm test:mutation
```

Use `pnpm format` to apply formatting. Write a regression test for a bug and check that it fails
without the fix. Keep tests local with fake users and mocked network calls. Preserve both the
ES module and CommonJS entry points, including their TypeScript declarations. Older build tools must
be able to read them: `pnpm test:consumer` checks for ES2019 code and TypeScript 4.3 types.

The [API reference](https://permitio.github.io/permit-js/) comes from the comments in `src`, the
README and the migration guide. This command builds it in `tools/reference/dist`, and fails on a
warning, such as a broken link:

```sh
pnpm run reference
```

TypeDoc needs TypeScript 6, so it has a package of its own in `tools/reference`. Dependabot leaves
that package out: update it by hand.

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

A change that breaks code of a user needs a new major version and an entry in
[MIGRATION.md](MIGRATION.md). Never change the id of an entry: error messages and the changelog name
it.

## Releases

Only maintainers publish releases. A merge into `main` does not publish a package. The
[npm workflow](.github/workflows/js_sdk_publish.yaml) does, in these steps:

1. Commit the version in `package.json` with a pull request: `x.y.z` for a stable release, or
   `x.y.z-rc.N` for a release candidate.
2. When CI has passed on `main`, run the workflow there by hand. It builds and tests the package,
   and stops before publishing. It posts nothing to Slack.
3. Publish a GitHub release for that commit. Its tag is the committed version, without a `v`. Mark
   a release candidate as a pre-release.
4. The workflow builds and tests the package again. Then a reviewer of the `release` environment
   approves the publish job, within the 7 days that the archive is kept.
5. The workflow publishes the archive using npm Trusted Publishing, and compares the npm download
   with it.

A stable release gets the npm tag `latest`, and a release candidate gets `rc`. The workflow refuses
a version that would move a tag back to an older one. The rules are in
[npm-dist-tag.mjs](.github/scripts/npm-dist-tag.mjs).

If the publish job fails, use **Re-run failed jobs** on the same run, for up to 30 days. When npm
already has the version, the rerun uploads nothing: it verifies an identical archive and rejects a
conflicting one. When the 7 days are over, the archive is gone, so use **Re-run all jobs**, which
builds it again.

Releases run one at a time. Publish one only when the run of the one before has ended: when a third
arrives, GitHub cancels the one that waits, without a Slack message.

A stable release also starts `reference.yml`, which deploys the API reference without waiting for npm.
To repeat only that, run it on the tag of the newest stable release. It needs two settings that an
administrator makes once: GitHub Pages with the source "GitHub Actions", and an environment
`github-pages` that release tags may deploy to.
