import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { parse } from 'yaml';

const directory = '.github/workflows';
const workflows = Object.fromEntries(
  readdirSync(directory)
    .filter((file) => /\.ya?ml$/u.test(file))
    .map((file) => [file, parse(readFileSync(`${directory}/${file}`, 'utf8'))]),
);
const ci = workflows['ci.yml'];
const release = workflows['js_sdk_publish.yaml'];
const { CI: gate } = ci.jobs;

test('every PR job belongs to one aggregate check, including stacked PRs', () => {
  const prs = Object.values(workflows).filter((workflow) => 'pull_request' in workflow.on);
  assert.deepEqual(prs, [ci]);
  assert.equal(ci.on.pull_request, null);
  assert.deepEqual(ci.on.push.branches, ['main']);
  assert.ok(ci.jobs.check.strategy.matrix.node.some((version) => version.startsWith('24.')));
  assert.equal(gate.name, 'CI');
  assert.equal(gate.if, 'always()');
  assert.deepEqual(
    new Set(gate.needs),
    new Set(Object.keys(ci.jobs).filter((name) => name !== 'CI' && name !== 'alert')),
  );
  assert.deepEqual(ci.jobs.alert.needs, ['CI']);
  assert.match(ci.jobs.alert.if, /github\.event_name == 'push'/u);
  assert.equal(ci.jobs['secret-scan'].steps[0].with['fetch-depth'], 0);
});

function passes(event, overrides) {
  const jobs = Object.fromEntries(gate.needs.map((job) => [job, { result: 'success' }]));
  for (const [job, result] of Object.entries(overrides)) jobs[job].result = result;
  const check = spawnSync('bash', ['-euo', 'pipefail', '-c', gate.steps.at(-1).run], {
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: event, RESULTS: JSON.stringify(jobs) },
  });
  assert.ok([0, 1].includes(check.status), check.stderr.toString());
  return check.status === 0;
}

test('CI rejects every unsuccessful PR job and permits only the expected push skip', () => {
  assert.ok(passes('pull_request', {}));
  for (const job of gate.needs) {
    for (const result of ['cancelled', 'failure', 'skipped']) {
      assert.ok(!passes('pull_request', { [job]: result }));
    }
  }
  assert.ok(passes('push', { 'dependency-review': 'skipped' }));
  assert.ok(!passes('push', { 'dependency-review': 'skipped', check: 'skipped' }));
});

test('the checks that run on a release also run on every PR', () => {
  for (const job of [ci.jobs.check, release.jobs.candidate]) {
    const commands = job.steps.map((step) => step.run).filter(Boolean);
    const audit = commands.indexOf('node .github/scripts/audit.mjs');
    const install = commands.indexOf('pnpm install --frozen-lockfile --ignore-scripts');
    assert.ok(audit >= 0 && install > audit);
    assert.ok(commands.includes('bash .github/scripts/check-sdk.sh'));
    assert.ok(commands.some((run) => run.includes('prek run --all-files')));
  }
});

test('OIDC is confined to publishing a checked artifact after release approval', () => {
  assert.deepEqual(release.on, { release: { types: ['published'] } });
  assert.equal(release.jobs.candidate.environment, 'release');
  const publish = release.jobs.publish_js_sdk;
  assert.equal(publish.needs, 'candidate');
  assert.equal(publish.env.NODE_AUTH_TOKEN, '');
  assert.equal(publish.permissions['id-token'], 'write');
  const steps = publish.steps;
  const download = steps.findIndex((step) => step.uses?.startsWith('actions/download-artifact@'));
  const digest = steps.findIndex((step) => step.run?.includes('sha256sum --check'));
  const upload = steps.findIndex((step) => step.run === 'node .github/scripts/npm-release.mjs');
  assert.ok(download >= 0 && digest > download && upload > digest);
  assert.ok(steps[upload]['timeout-minutes'] >= 30);
  for (const workflow of Object.values(workflows)) {
    assert.ok(['read', undefined].includes(workflow.permissions?.contents));
    assert.equal(workflow.permissions?.['id-token'], undefined);
    for (const job of Object.values(workflow.jobs)) {
      assert.equal(job['runs-on'], 'ubuntu-24.04');
      assert.ok(job['timeout-minutes'] > 0);
      if (job !== publish) assert.equal(job.permissions?.['id-token'], undefined);
      for (const step of job.steps) {
        if (step.uses?.startsWith('actions/checkout@')) {
          assert.equal(step.with['persist-credentials'], false);
        }
        if (step.uses?.startsWith('actions/setup-node@')) {
          assert.equal(step.with['package-manager-cache'], false);
        }
      }
    }
  }
});

test('invalid release tags and prereleases fail before building the package', () => {
  for (const [tag, prerelease] of [
    ['v1.0.0', 'false'],
    ['1.2.3', 'true'],
    ['1.1', 'false'],
  ]) {
    const run = spawnSync('bash', ['.github/scripts/check-sdk.sh'], {
      env: { GITHUB_EVENT_NAME: 'release', RELEASE_TAG: tag, PRERELEASE: prerelease },
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr.toString(), /Only stable/u);
  }
});

test('missing secret scan endpoints cannot silently pass', () => {
  const scan = spawnSync('bash', ['.github/scripts/scan-commits.sh'], {
    env: { PATH: process.env.PATH, SCAN_BASE: 'missing', SCAN_HEAD: 'invalid' },
  });
  assert.equal(scan.status, 2);
  assert.match(scan.stderr.toString(), /available commits|full history/u);
});
