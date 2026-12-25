import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { combine } from '#scripts/audit.mjs';

function scan() {
  return {
    status: 0,
    report: {
      advisories: {},
      metadata: {
        totalDependencies: 4,
        vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 },
      },
    },
  };
}

function vulnerable() {
  const result = scan();
  result.status = 1;
  result.report.metadata.vulnerabilities.high = 1;
  result.report.advisories[1] = {
    id: 1,
    severity: 'high',
    module_name: 'example',
    url: 'https://example.com/advisory',
  };
  return result;
}

test('locked and fresh scans count each advisory only once', () => {
  const { metadata, advisories } = combine([vulnerable(), vulnerable()]);
  assert.equal(metadata.totalDependencies, 8);
  assert.equal(metadata.vulnerabilities.high, 1);
  assert.equal(Object.keys(advisories).length, 1);
  assert.equal(combine([scan(), scan()]).metadata.vulnerabilities.high, 0);
});

test('an incomplete scan, empty inventory or inconsistent finding cannot pass', () => {
  assert.throws(() => combine([]), /No dependencies/u);
  const empty = scan();
  empty.report.metadata.totalDependencies = 0;
  assert.throws(() => combine([scan(), empty]), /inventory/u);
  const incomplete = scan();
  incomplete.report.metadata.vulnerabilities.high = 2;
  assert.throws(() => combine([incomplete]), /Invalid high count/u);
  const malformed = vulnerable();
  delete malformed.report.advisories[1].module_name;
  assert.throws(() => combine([malformed]), /incomplete finding/u);
  const conflicting = vulnerable();
  conflicting.report.advisories[1].module_name = 'another';
  assert.throws(() => combine([vulnerable(), conflicting]), /Conflicting/u);
  assert.throws(() => combine([{ ...scan(), status: 2 }]), /exit status/u);
});

/** Runs the audit command on a package, with a pnpm that reports the given scan every time. */
function audit(manifest, { status, report } = scan()) {
  const cwd = mkdtempSync(join(tmpdir(), 'audit-'));
  try {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    const pnpm = `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$CALLS"
[[ $1 == audit ]] || exit 0
printf '%s' "$REPORT"
exit ${status}
`;
    writeFileSync(join(cwd, 'pnpm'), pnpm, { mode: 0o755 });
    const run = spawnSync(process.execPath, [resolve('.github/scripts/audit.mjs')], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: `${cwd}:${process.env.PATH}`,
        CALLS: join(cwd, 'calls'),
        REPORT: JSON.stringify(report),
      },
    });
    const calls = readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n');
    return { status: run.status, stderr: run.stderr, calls };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('a package without runtime dependencies needs only the audit of its lockfile', () => {
  for (const manifest of [{}, { dependencies: {} }]) {
    const { status, stderr, calls } = audit(manifest);
    assert.equal(status, 0, stderr);
    assert.deepEqual(calls, ['audit --json']);
    assert.equal(audit(manifest, vulnerable()).status, 1);
  }
});

test('runtime dependencies are exact and also audited as a new install resolves them', () => {
  const { status, stderr, calls } = audit({ dependencies: { example: '1.0.0' } });
  assert.equal(status, 0, stderr);
  assert.deepEqual([calls.length, calls[0], calls[2]], [3, 'audit --json', 'audit --json']);
  assert.match(calls[1], /^install --lockfile-only/u);
  const range = audit({ dependencies: { example: '^1.0.0' } });
  assert.equal(range.status, 2);
  assert.match(range.stderr, /exact/u);
});
