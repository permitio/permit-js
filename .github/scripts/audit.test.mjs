import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { readScan } from '#scripts/audit.mjs';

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

test('the report counts each advisory once, however many paths pnpm counts', () => {
  const found = vulnerable();
  found.report.metadata.vulnerabilities.high = 3;
  const { advisories, metadata } = readScan(found);
  assert.deepEqual(advisories, found.report.advisories);
  assert.deepEqual(metadata, vulnerable().report.metadata);
});

test('an incomplete scan, empty inventory or inconsistent finding cannot pass', () => {
  assert.throws(() => readScan({ status: 0, report: {} }), /inventory/u);
  const empty = scan();
  empty.report.metadata.totalDependencies = 0;
  assert.throws(() => readScan(empty), /inventory/u);
  const incomplete = scan();
  incomplete.report.metadata.vulnerabilities.high = 2;
  assert.throws(() => readScan(incomplete), /Invalid high count/u);
  const malformed = vulnerable();
  delete malformed.report.advisories[1].module_name;
  assert.throws(() => readScan(malformed), /incomplete finding/u);
  assert.throws(() => readScan({ ...scan(), status: 2 }), /exit status/u);
});

/** Runs the audit command with a pnpm that reports the given scan. */
function audit({ status, report }) {
  const cwd = mkdtempSync(join(tmpdir(), 'audit-'));
  try {
    const pnpm = `#!/usr/bin/env bash
[[ $* == 'audit --json' ]] || exit 9
printf '%s' "$REPORT"
exit ${status}
`;
    writeFileSync(join(cwd, 'pnpm'), pnpm, { mode: 0o755 });
    return spawnSync(process.execPath, [resolve('.github/scripts/audit.mjs')], {
      cwd,
      encoding: 'utf8',
      env: { PATH: `${cwd}:${process.env.PATH}`, REPORT: JSON.stringify(report) },
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('the command passes a clean lockfile, and fails for an advisory or a failed scan', () => {
  const clean = audit(scan());
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(audit(vulnerable()).status, 1);
  assert.equal(audit({ status: 1, report: {} }).status, 2);
});
