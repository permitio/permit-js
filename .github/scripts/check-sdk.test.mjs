import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const pnpm = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >>calls
case $1 in
  run) [[ $2 != test ]] || printf '%s' "$TESTS" >tests.json ;;
  pack) printf archive >"$PERMIT_JS_ARCHIVE" ;;
  sbom) printf '%s' "$SBOM" >sbom.json ;;
esac
`;
const tests = { numPassedTests: 1, numTotalTests: 1, success: true };
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** Runs the script in a package of its own, where pnpm only writes the files that it should. */
function check({ version = '0.8.0', dependencies, components = [], env = {} }) {
  const cwd = mkdtempSync(join(tmpdir(), 'check-sdk-'));
  const read = (file) => readFileSync(join(cwd, file), 'utf8');
  try {
    const manifest = JSON.stringify({ version, dependencies });
    writeFileSync(join(cwd, 'package.json'), manifest);
    cpSync('.github/scripts/npm-dist-tag.mjs', join(cwd, '.github/scripts/npm-dist-tag.mjs'));
    writeFileSync(join(cwd, 'pnpm'), pnpm, { mode: 0o755 });
    for (const file of ['calls', 'output']) writeFileSync(join(cwd, file), '');
    const run = spawnSync('bash', [resolve('.github/scripts/check-sdk.sh')], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: `${cwd}:${process.env.PATH}`,
        RUNNER_TEMP: cwd,
        GITHUB_OUTPUT: join(cwd, 'output'),
        TESTS: JSON.stringify(tests),
        SBOM: JSON.stringify({ components }),
        ...env,
      },
    });
    assert.equal(read('package.json'), manifest);
    return { status: run.status, stderr: run.stderr, calls: read('calls'), output: read('output') };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const release = (tag, prerelease) => ({
  GITHUB_EVENT_NAME: 'release',
  RELEASE_TAG: tag,
  PRERELEASE: prerelease,
});

test('a release, a manual run and a pull request build the committed version', () => {
  const manual = { GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_TAG: '', PRERELEASE: '' };
  for (const [version, env] of [
    ['0.8.0', release('0.8.0', 'false')],
    ['0.8.0-rc.1', release('0.8.0-rc.1', 'true')],
    ['0.8.0-rc.1', manual],
    ['0.8.0-rc.1', { GITHUB_EVENT_NAME: 'pull_request' }],
  ]) {
    const { status, stderr, calls, output } = check({ version, env });
    assert.equal(status, 0, stderr);
    assert.match(calls, /^run test .*\nrun build\npack .*\nrun test:consumer\nsbom --prod .*\n$/u);
    const sbom = sha256(JSON.stringify({ components: [] }));
    assert.equal(output, `archive=${sha256('archive')}\nsbom=${sbom}\n`);
  }
});

test('a release that does not fit the committed version stops before the tests', () => {
  for (const [version, env] of [
    ['0.8.0', release('0.8.1', 'false')],
    ['0.8.0', release('v0.8.0', 'false')],
    ['0.8.0', release('0.8.0', 'true')],
    ['0.8.0-rc.1', release('0.8.0-rc.1', 'false')],
    ['0.8.0-rc.1', release('0.8.0', 'false')],
    ['0.8.0-beta.1', release('0.8.0-beta.1', 'true')],
    ['0.8.0-beta.1', { GITHUB_EVENT_NAME: 'pull_request' }],
  ]) {
    const { status, stderr, calls, output } = check({ version, env });
    assert.equal(status, 1);
    assert.match(stderr, /^::error::.*0\.8\.0/u);
    assert.deepEqual([calls, output], ['', '']);
  }
});

test('the inventory is empty only for a package without runtime dependencies', () => {
  const dependencies = { example: '1.0.0' };
  const components = [{ name: 'example' }];
  assert.equal(check({ dependencies, components }).status, 0);
  assert.equal(check({ dependencies: {}, components: [] }).status, 0);
  assert.notEqual(check({ dependencies, components: [] }).status, 0);
  assert.notEqual(check({ components }).status, 0);
  assert.notEqual(check({ components: null }).status, 0);
});

test('a failed or missing test stops the script before the build', () => {
  for (const result of [
    { numPassedTests: 0, numTotalTests: 0 },
    { numPassedTests: 1, numTotalTests: 2 },
    { success: false },
  ]) {
    const { status, calls } = check({ env: { TESTS: JSON.stringify({ ...tests, ...result }) } });
    assert.equal(status, 1);
    assert.doesNotMatch(calls, /build/u);
  }
});
