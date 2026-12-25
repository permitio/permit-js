import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { parse } from 'yaml';

import { parseVersion } from '#scripts/npm-dist-tag.mjs';

const directory = '.github/workflows';
const workflows = Object.fromEntries(
  readdirSync(directory)
    .filter((file) => /\.ya?ml$/u.test(file))
    .map((file) => [file, parse(readFileSync(`${directory}/${file}`, 'utf8'))]),
);
const ci = workflows['ci.yml'];
const release = workflows['js_sdk_publish.yaml'];
const reference = workflows['reference.yml'];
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
    assert.ok(commands.some((run) => run.startsWith('node --test .github/scripts/*.test.mjs ')));
  }
});

test('the required check runs the browser tests on the built package', () => {
  const commands = ci.jobs.browsers.steps.map((step) => step.run).filter(Boolean);
  const build = commands.indexOf('pnpm run build');
  assert.ok(build >= 0 && commands.indexOf('pnpm run test:e2e') > build);
  assert.ok(gate.needs.includes('browsers'));
});

test('no check before a merge or a publish can be left out or fail unseen', () => {
  const checks = [...gate.needs.map((name) => ci.jobs[name]), release.jobs.candidate];
  for (const job of [...checks, gate, release.jobs.publish_js_sdk]) {
    for (const part of [job, ...job.steps]) assert.equal(part['continue-on-error'], undefined);
    for (const step of job.steps) {
      assert.ok([undefined, "startsWith(matrix.node, '24.')"].includes(step.if), step.name);
    }
  }
});

const digestStep = release.jobs.publish_js_sdk.steps.find(
  ({ name }) => name === 'Require the tested archive and its dependency inventory',
);

test('only the archive and the inventory that were tested are published', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'digest-'));
  const sha256 = (text) => createHash('sha256').update(text).digest('hex');
  const check = (env) =>
    spawnSync('bash', ['-euo', 'pipefail', '-c', digestStep.run], {
      cwd,
      env: { PATH: process.env.PATH, ...env },
    }).status;
  const [archive, sbom, other] = ['archive', 'sbom', 'other'].map(sha256);
  try {
    writeFileSync(join(cwd, 'permit-js.tgz'), 'archive');
    writeFileSync(join(cwd, 'sbom.json'), 'sbom');
    assert.equal(check({ ARCHIVE: archive, SBOM: sbom }), 0);
    // GitHub gives an output that is missing as an empty text.
    for (const digest of [other, '', archive.slice(1)]) {
      assert.notEqual(check({ ARCHIVE: digest, SBOM: sbom }), 0, `archive ${digest}`);
      assert.notEqual(check({ ARCHIVE: archive, SBOM: digest }), 0, `inventory ${digest}`);
    }
    assert.notEqual(check({ ARCHIVE: '', SBOM: '' }), 0);
    rmSync(join(cwd, 'permit-js.tgz'));
    assert.notEqual(check({ ARCHIVE: archive, SBOM: sbom }), 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('OIDC is confined to publishing a checked artifact after release approval', () => {
  assert.deepEqual(release.on, { release: { types: ['published'] }, workflow_dispatch: {} });
  const publish = release.jobs.publish_js_sdk;
  assert.equal(publish.environment, 'release');
  assert.equal(publish.needs, 'candidate');
  assert.equal(publish.env.NODE_AUTH_TOKEN, '');
  assert.deepEqual(publish.permissions, {
    contents: 'read',
    'id-token': 'write',
    attestations: 'write',
    'artifact-metadata': 'write',
  });
  const steps = publish.steps;
  const download = steps.findIndex((step) => step.uses?.startsWith('actions/download-artifact@'));
  const digest = steps.indexOf(digestStep);
  const upload = steps.findIndex((step) => step.run === 'node .github/scripts/npm-release.mjs');
  assert.ok(download >= 0 && digest > download && upload > digest);
  assert.ok(steps[upload]['timeout-minutes'] >= 30);
  const attest = steps.filter((step) => step.uses?.startsWith('actions/attest@'));
  assert.deepEqual(
    attest.map((step) => step.with),
    [
      { 'subject-path': 'permit-js.tgz' },
      { 'subject-path': 'permit-js.tgz', 'sbom-path': 'sbom.json' },
    ],
  );
  assert.ok(attest.every((step) => steps.indexOf(step) > digest && steps.indexOf(step) < upload));
  assert.match(steps.at(-1).run, /^gh attestation verify permit-js\.tgz /u);
  for (const workflow of Object.values(workflows)) {
    assert.ok(['read', undefined].includes(workflow.permissions?.contents));
    assert.equal(workflow.permissions?.['id-token'], undefined);
    for (const job of Object.values(workflow.jobs)) {
      assert.equal(job['runs-on'], 'ubuntu-24.04');
      assert.ok(job['timeout-minutes'] > 0);
      for (const step of job.steps) {
        if (step.uses?.startsWith('actions/checkout@')) {
          assert.equal(step.with['persist-credentials'], false);
          // Only the commit of the run was checked, so nothing else may be built.
          assert.equal(step.with.ref, undefined);
        }
        if (step.uses?.startsWith('actions/setup-node@')) {
          assert.equal(step.with['package-manager-cache'], false);
        }
      }
    }
  }
});

test('only the jobs in this list can write, each to the scopes it names', () => {
  const writes = Object.entries(workflows).flatMap(([file, { jobs }]) =>
    Object.entries(jobs).flatMap(([id, { permissions = {} }]) =>
      Object.entries(permissions)
        .filter(([, access]) => access !== 'read')
        .map(([scope]) => `${file} ${id} ${scope}`),
    ),
  );
  // Publishing and the deployment to GitHub Pages each need a token, in separate workflows.
  const expected = [
    'ci.yml dependency-review pull-requests',
    'js_sdk_publish.yaml publish_js_sdk id-token',
    'js_sdk_publish.yaml publish_js_sdk attestations',
    'js_sdk_publish.yaml publish_js_sdk artifact-metadata',
    'reference.yml deploy id-token',
    'reference.yml deploy pages',
    'security.yml gitleaks security-events',
  ];
  assert.deepEqual(new Set(writes), new Set(expected));
});

test('a manual run builds the package and stops before publishing', () => {
  const { candidate, publish_js_sdk: publish, notify } = release.jobs;
  assert.equal(candidate.if, "github.repository == 'permitio/permit-js'");
  assert.equal(candidate.environment, undefined);
  assert.deepEqual(candidate.permissions, { actions: 'read', contents: 'read' });
  assert.doesNotMatch(JSON.stringify(candidate), /secrets\./u);
  assert.equal(publish.if, "github.event_name == 'release'");
  assert.equal(condition(notify), "always() && github.event_name == 'release'");
  // GitHub cancels the run that waits in a group when another one arrives. The releases share one
  // group, so that two of them never compare and move the npm tags at the same time.
  assert.deepEqual(release.concurrency, {
    group: '${{ github.workflow }}-${{ github.event_name }}',
    'cancel-in-progress': false,
  });
});

test('the site shows the API reference of a final release', () => {
  assert.deepEqual(reference.on, { release: { types: ['published'] }, workflow_dispatch: null });
  const { build, deploy } = reference.jobs;
  assert.equal(build.if, "github.ref_type == 'tag' && !contains(github.ref_name, '-')");
  assert.equal(deploy.needs, 'build');
  assert.equal(deploy.environment.name, 'github-pages');
  // Nothing of this repository runs beside the token that can change the site.
  assert.deepEqual(
    deploy.steps.map(({ uses }) => uses.split('@', 1)[0]),
    ['actions/deploy-pages'],
  );
  for (const { steps } of [ci.jobs.check, build]) {
    assert.ok(steps.some(({ run }) => run === 'pnpm run reference'));
  }
});

test('a package is built only from a commit on main whose CI run passed', () => {
  const { steps } = release.jobs.candidate;
  const { run } = steps.find(
    ({ name }) => name === 'Require a successful main CI run for this commit',
  );
  const cwd = mkdtempSync(join(tmpdir(), 'main-ci-'));
  const env = {
    PATH: `${cwd}:${process.env.PATH}`,
    GITHUB_REPOSITORY: 'permitio/permit-js',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, input: '', encoding: 'utf8' }).trim();
  const check = (commit, answer, status = 0) => {
    const gh = `#!/usr/bin/env bash
printf '%s' "$2" >asked
printf '%s' '${JSON.stringify(answer)}'
exit ${status}
`;
    writeFileSync(join(cwd, 'gh'), gh, { mode: 0o755 });
    return spawnSync('bash', ['-euo', 'pipefail', '-c', run], {
      cwd,
      encoding: 'utf8',
      env: { ...env, GITHUB_SHA: commit },
    });
  };
  const passed = { workflow_runs: [{ conclusion: 'success' }] };
  try {
    git('init', '--quiet');
    const tree = git('mktree');
    const main = git('commit-tree', tree, '-m', 'main');
    const branch = git('commit-tree', tree, '-p', main, '-m', 'branch');
    git('update-ref', 'refs/remotes/origin/main', main);

    const released = check(main, passed);
    assert.equal(released.status, 0, released.stderr);
    const asked = new URL(readFileSync(join(cwd, 'asked'), 'utf8'), 'https://api.github.com');
    assert.equal(asked.pathname, '/repos/permitio/permit-js/actions/workflows/ci.yml/runs');
    const { event, branch: ref, head_sha: commit } = Object.fromEntries(asked.searchParams);
    assert.deepEqual([event, ref, commit], ['push', 'main', main]);

    const unmerged = check(branch, passed);
    assert.equal(unmerged.status, 1);
    assert.match(unmerged.stderr, /not on main/u);
    for (const [answer, status] of [
      [{ workflow_runs: [] }],
      [{ workflow_runs: [{ conclusion: null }] }],
      [{ workflow_runs: [{ conclusion: 'failure' }] }],
      [{ workflow_runs: [{ conclusion: 'cancelled' }] }],
      [{}],
      [passed, 1],
    ]) {
      const refused = check(main, answer, status);
      assert.equal(refused.status, 1, JSON.stringify(answer));
      assert.match(refused.stderr, /CI has not passed/u);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('every PR runs the mutation check on the lines that it changes', () => {
  const { steps } = ci.jobs.check;
  assert.equal(steps[0].with['fetch-depth'], 2);
  assert.ok(steps.some(({ run }) => run === 'pnpm run test:mutation HEAD^1'));
});

test('missing secret scan endpoints cannot silently pass', () => {
  const scan = spawnSync('bash', ['.github/scripts/scan-commits.sh'], {
    env: { PATH: process.env.PATH, SCAN_BASE: 'missing', SCAN_HEAD: 'invalid' },
  });
  assert.equal(scan.status, 2);
  assert.match(scan.stderr.toString(), /available commits|full history/u);
});

const team = 'PERMITIO_RND_SLACK_WEBHOOK_URL';
const security = 'PERMITIO_SECURITY_ALERTS_SLACK_WEBHOOK_URL';
const messages = [
  { file: 'ci.yml', id: 'alert', message: 'checks', webhook: team },
  { file: 'js_sdk_publish.yaml', id: 'notify', message: 'release', webhook: team },
  { file: 'security.yml', id: 'notify', message: 'security-scan', webhook: security },
].map((entry) => {
  const job = workflows[entry.file].jobs[entry.id];
  return { ...entry, job, post: job.steps.find(({ id }) => id === 'post'), last: job.steps.at(-1) };
});
const expression = (code) => `\${{ ${code} }}`;
const condition = ({ if: code = '' }) => code.replace(/^\$\{\{ (.*) \}\}$/u, '$1');

test('only the Slack jobs read a webhook, and each posts with the pinned action', () => {
  for (const [file, { jobs }] of Object.entries(workflows)) {
    const entry = messages.find((candidate) => candidate.file === file);
    const reads = JSON.stringify(jobs).match(/\w*SLACK_WEBHOOK_URL/gu) ?? [];
    assert.deepEqual(reads, entry ? [entry.webhook, entry.webhook] : [], file);
    const posts = Object.values(jobs)
      .flatMap(({ steps }) => steps)
      .filter(({ uses }) => /slack/iu.test(uses ?? ''));
    assert.deepEqual(posts, entry ? [entry.post] : [], file);
  }
  for (const { post } of messages) {
    assert.match(post.uses, /^permitio\/actions\/slack-notify@[\da-f]{40}$/u);
  }
});

for (const { file, id, message, webhook, job, post, last } of messages) {
  test(`${file} posts whatever came before, and a refused post fails the job`, () => {
    assert.equal(post.with['webhook-url'], expression(`secrets.${webhook}`));
    assert.equal(post.with.message, message);
    assert.equal(post.with.needs, expression('toJSON(needs)'));
    assert.equal(post.with['dry-run'], undefined);
    for (const part of [job, ...job.steps]) assert.match(condition(part), /^always\(\)/u);
    for (const part of [job, post, last]) assert.equal(part['continue-on-error'], undefined);
    if (id !== 'notify') return;
    const others = Object.keys(workflows[file].jobs).filter((name) => name !== id);
    assert.deepEqual(new Set(job.needs), new Set(others));
  });

  // The action refuses an unknown name only when the workflow runs.
  test(`${file} reports every job it needs and names only outputs that exist`, () => {
    const { parts, jobs = parts ?? [] } = JSON.parse(post.with.config);
    const named = jobs.map((part) => part.job).filter(Boolean);
    assert.deepEqual(named, message === 'checks' ? [] : job.needs);
    const steps = new Set(job.steps.map((step) => step.id));
    for (const { step } of jobs) assert.ok(!step || steps.has(step), step);
    const names = post.with.config.matchAll(
      /\{needs\.(?<need>[\w-]+)\.outputs\.(?<name>[\w-]+)\}/gu,
    );
    for (const { groups } of names) {
      assert.ok(groups.name in workflows[file].jobs[groups.need].outputs, groups.name);
    }
  });

  test(`${file} ends with a text of its own for an action that did not start`, () => {
    assert.equal(condition(last), "always() && steps.post.outputs.outcome == ''");
    assert.equal(last.env.WEBHOOK, expression(`secrets.${webhook}`));
    assert.equal(last.run, messages[0].last.run);
    // Nothing escapes the text, so it holds no branch, tag or other text from outside.
    const values = last.env.TEXT.matchAll(/\$\{\{ (?<code>.*?) \}\}/gu);
    for (const { groups } of values) {
      assert.match(groups.code, /^(?:github\.repository|needs\.\w+\.result)$/u);
    }
  });
}

test('the release message takes the same tags as the scripts and the npm tag they chose', () => {
  const { publish_js_sdk: publish, notify } = release.jobs;
  const config = JSON.parse(notify.steps.find(({ id }) => id === 'post').with.config);
  const pattern = new RegExp(`^(?:${config['tag-pattern']})$`, 'u');
  for (const tag of ['0.8.0', '10.20.30', '0.8.0-rc.0', '0.8.0-rc.12']) {
    assert.match(tag, pattern);
    parseVersion(tag);
  }
  for (const tag of ['v0.8.0', '0.8', '00.8.0', '0.8.0-rc', '0.8.0-rc.01', '0.8.0-beta.1']) {
    assert.doesNotMatch(tag, pattern);
    assert.throws(() => parseVersion(tag));
  }
  assert.equal(config['npm-tag'], '{needs.publish_js_sdk.outputs.npm-tag}');
  assert.deepEqual(publish.outputs, { 'npm-tag': expression('steps.publish.outputs.npm-tag') });
  const { run, env } = publish.steps.find(({ id }) => id === 'publish');
  assert.equal(run, 'node .github/scripts/npm-release.mjs');
  const tag = expression('github.event.release.tag_name');
  assert.deepEqual(env, { RELEASE_TAG: tag });
  assert.deepEqual(release.jobs.candidate.steps.find(({ id }) => id === 'pack').env, {
    RELEASE_TAG: tag,
    PRERELEASE: expression('github.event.release.prerelease'),
  });
});

test('the weekly message reads the report that the audit job saves', () => {
  const { audit, notify } = workflows['security.yml'].jobs;
  const upload = audit.steps.find(({ uses }) => uses?.startsWith('actions/upload-artifact@'));
  const download = notify.steps.find(({ id }) => id === 'download');
  assert.equal(upload.with.path, `${expression('runner.temp')}/audit.json`);
  assert.equal(download['continue-on-error'], true);
  assert.deepEqual(download.with, {
    name: upload.with.name,
    path: `${expression('runner.temp')}/audit`,
  });
  const { parts } = JSON.parse(notify.steps.find(({ id }) => id === 'post').with.config);
  assert.equal(parts[0].file, '{env.RUNNER_TEMP}/audit/audit.json');
});

test('the last step keeps the webhook off the command line and fails when Slack refuses', () => {
  const webhook = 'https://hooks.slack.com/services/T000/B000/planted';
  const curl = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" >"$OUT/args"
cat "\${!#}" >"$OUT/config"
cat >"$OUT/payload"
exit "$STATUS"
`;
  for (const status of [0, 22]) {
    const out = mkdtempSync(join(tmpdir(), 'slack-step-'));
    try {
      writeFileSync(join(out, 'curl'), curl, { mode: 0o755 });
      const step = spawnSync('bash', ['-euo', 'pipefail', '-c', messages[0].last.run], {
        encoding: 'utf8',
        env: {
          PATH: `${out}:${process.env.PATH}`,
          OUT: out,
          STATUS: String(status),
          WEBHOOK: webhook,
          TEXT: 'The "scan" failed.',
          RUN: 'https://github.com/run',
        },
      });
      const read = (name) => readFileSync(join(out, name), 'utf8');
      assert.equal(step.status, status);
      assert.deepEqual(JSON.parse(read('payload')), {
        text: 'The "scan" failed. <https://github.com/run|View the run>',
      });
      assert.equal(read('config'), `url = "${webhook}"\n`);
      assert.doesNotMatch(read('args') + step.stdout + step.stderr, /planted/u);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }
});
