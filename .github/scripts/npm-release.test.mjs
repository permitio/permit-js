import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { publishAndVerify } from '#scripts/npm-release.mjs';

const name = '@permitio/permit-js';
const bytes = Buffer.from('candidate');
const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');

function metadata(latest = '0.7.0') {
  const release = { version: latest, name, dist: { integrity } };
  return { name, 'dist-tags': { latest }, versions: { [latest]: release } };
}

function withVersion(release) {
  const data = metadata();
  data.versions[release.version] = release;
  return data;
}

function registry(t, data = metadata()) {
  let elapsed = 0;
  return {
    bytes,
    version: '0.8.0',
    request: t.mock.fn(async () => Response.json(data)),
    publish: t.mock.fn(),
    pack: t.mock.fn(async () => bytes),
    now: () => elapsed,
    wait: (delay) => {
      elapsed += delay;
    },
  };
}

test('publishes once and retries only the download during registry propagation', async (t) => {
  const run = registry(t);
  run.pack = t.mock.fn(async () => {
    if (run.now() < 300_000) throw Object.assign(new Error(), { code: 'E404' });
    return bytes;
  });
  run.pack.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error(), { stderr: 'npm error code ETARGET\n' });
  });
  assert.equal(await publishAndVerify(run), 'latest');
  assert.deepEqual(run.publish.mock.calls[0].arguments, ['latest']);
  assert.equal(run.publish.mock.callCount(), 1);
  assert.equal(run.request.mock.callCount(), 1);
  const [url] = run.request.mock.calls[0].arguments;
  assert.equal(url, 'https://registry.npmjs.org/@permitio%2fpermit-js?write=true');
  assert.equal(run.now(), 300_000);
});

test('an identical published release is verified without touching the dist-tag', async (t) => {
  const data = metadata('0.8.0');
  data['dist-tags'].rc = '0.8.0-rc.1';
  data.versions['0.8.0-rc.1'] = { version: '0.8.0-rc.1', name, dist: { integrity } };
  for (const [version, tag] of [
    ['0.8.0', 'latest'],
    ['0.8.0-rc.1', 'rc'],
  ]) {
    const run = registry(t, data);
    assert.equal(await publishAndVerify({ ...run, version }), tag);
    assert.equal(run.publish.mock.callCount(), 0);
    assert.equal(run.pack.mock.callCount(), 1);
  }
});

test('a candidate is uploaded as rc and refused when a dist-tag is ahead of it', async (t) => {
  const run = registry(t);
  assert.equal(await publishAndVerify({ ...run, version: '0.8.0-rc.1' }), 'rc');
  assert.deepEqual(run.publish.mock.calls[0].arguments, ['rc']);
  for (const [latest, rc] of [
    ['0.8.0', undefined],
    ['0.7.0', '0.8.0-rc.2'],
  ]) {
    const data = metadata(latest);
    if (rc) data['dist-tags'].rc = rc;
    const late = registry(t, data);
    await assert.rejects(publishAndVerify({ ...late, version: '0.8.0-rc.1' }), /Refusing/u);
    assert.equal(late.publish.mock.callCount(), 0);
  }
});

test('an incomplete, conflicting or stale registry response prevents upload', async (t) => {
  for (const data of [
    {},
    { ...metadata(), name: 'unrelated' },
    { ...metadata(), versions: {} },
    metadata('0.8.1'),
    { ...metadata(), versions: { ...metadata().versions, '0.8.0': {} } },
    withVersion({ version: '0.8.0', name, dist: { integrity: 'sha512-other' } }),
    withVersion({ version: '0.8.0', name }),
  ]) {
    const run = registry(t, data);
    await assert.rejects(publishAndVerify(run), /Incomplete|Refusing|Conflicting/u);
    assert.equal(run.publish.mock.callCount(), 0);
    assert.equal(run.pack.mock.callCount(), 0);
  }
  const run = registry(t);
  run.request = async () => new Response(null, { status: 404 });
  await assert.rejects(publishAndVerify(run), /HTTP 404/u);
  assert.equal(run.publish.mock.callCount(), 0);
});

test('rejects invalid tags before any request and compares numeric versions', async (t) => {
  const run = registry(t, metadata('0.9.1'));
  for (const version of ['v1.2.3', '0.1.0-beta.0', '01.0.0', '0.8.0\n']) {
    await assert.rejects(publishAndVerify({ ...run, version }), /x\.y\.z/u);
  }
  assert.equal(run.request.mock.callCount(), 0);
  await publishAndVerify({ ...run, version: '0.10.0' });
  assert.equal(run.publish.mock.callCount(), 1);
});

test('a failed upload is never automatically retried', async (t) => {
  const run = registry(t);
  run.publish = t.mock.fn(() => {
    throw new Error('upload failed');
  });
  await assert.rejects(publishAndVerify(run), /upload failed/u);
  assert.equal(run.publish.mock.callCount(), 1);
  assert.equal(run.pack.mock.callCount(), 0);
});

test('different bytes and permanent errors fail immediately', async (t) => {
  const run = registry(t);
  run.pack = async () => Buffer.from('different');
  await assert.rejects(publishAndVerify(run), /bytes differ/u);
  for (const code of ['EINTEGRITY', 'E403']) {
    run.pack = async () => {
      throw Object.assign(new Error(code), { code });
    };
    await assert.rejects(publishAndVerify(run), { code });
  }
  assert.equal(run.now(), 0);
});

test('the last attempt fits the ten minute deadline', async (t) => {
  const run = registry(t);
  run.pack = t.mock.fn(() => {
    throw Object.assign(new Error(), { code: 'E503' });
  });
  await assert.rejects(publishAndVerify(run), /within 10 minutes/u);
  assert.equal(run.now(), 600_000);
  assert.deepEqual(run.pack.mock.calls.at(-1).arguments, ['0.8.0', 15_000]);
  assert.equal(run.publish.mock.callCount(), 1);
});

/** Runs the publish command on an archive of `version`, with a registry and an npm of its own. */
function release({ version, tag = version, data = () => metadata(), packed = name }) {
  const cwd = mkdtempSync(join(tmpdir(), 'npm-release-'));
  try {
    mkdirSync(join(cwd, 'package'));
    writeFileSync(join(cwd, 'package/package.json'), JSON.stringify({ name: packed, version }));
    execFileSync('tar', ['-czf', 'permit-js.tgz', 'package'], { cwd });
    const npm = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >>"$RUN/calls"
[[ $1 == pack ]] || exit 0
cp "$RUN/permit-js.tgz" permitio-permit-js-${version}.tgz
printf '[{"filename":"permitio-permit-js-${version}.tgz"}]'
`;
    writeFileSync(join(cwd, 'npm'), npm, { mode: 0o755 });
    for (const file of ['calls', 'output']) writeFileSync(join(cwd, file), '');
    const answer = JSON.stringify(data(readFileSync(join(cwd, 'permit-js.tgz'))));
    const mock = 'globalThis.fetch = async () => new Response(process.env.ANSWER);';
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(mock)}`,
        resolve('.github/scripts/npm-release.mjs'),
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          PATH: `${cwd}:${process.env.PATH}`,
          RUN: cwd,
          ANSWER: answer,
          RELEASE_TAG: tag,
          GITHUB_OUTPUT: join(cwd, 'output'),
        },
      },
    );
    const read = (file) => readFileSync(join(cwd, file), 'utf8');
    return { status: run.status, stderr: run.stderr, calls: read('calls'), output: read('output') };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('the publish command gives npm and Slack the chosen dist-tag', () => {
  for (const [version, tag] of [
    ['0.8.0', 'latest'],
    ['0.8.0-rc.1', 'rc'],
  ]) {
    const { status, stderr, calls, output } = release({ version });
    assert.equal(status, 0, stderr);
    const [publish, pack] = calls.split('\n');
    assert.equal(
      publish,
      'publish permit-js.tgz --ignore-scripts --access public --provenance ' +
        `--tag ${tag} --registry https://registry.npmjs.org`,
    );
    assert.ok(pack.startsWith(`pack ${name}@${version} `));
    assert.match(pack, / --registry https:\/\/registry\.npmjs\.org /u);
    assert.equal(output, `npm-tag=${tag}\n`);
  }
});

test('the publish command uploads nothing twice and nothing under another tag', () => {
  const again = release({
    version: '0.8.0',
    data: (archive) => {
      const sha512 = createHash('sha512').update(archive).digest('base64');
      const data = metadata('0.8.0');
      data.versions['0.8.0'].dist.integrity = `sha512-${sha512}`;
      return data;
    },
  });
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.calls, /publish/u);
  assert.equal(again.output, 'npm-tag=latest\n');
  for (const other of [
    release({ version: '0.8.0-rc.1', tag: '0.8.0' }),
    release({ version: '0.8.0', packed: 'permit-js' }),
  ]) {
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /does not match the package name and release tag/u);
    assert.deepEqual([other.calls, other.output], ['', '']);
  }
});
