import assert from 'node:assert/strict';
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
