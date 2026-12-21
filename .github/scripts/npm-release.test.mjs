import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { publishAndVerify } from '#scripts/npm-release.mjs';

const name = '@permitio/permit-js';
const bytes = Buffer.from('candidate');
const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');

function metadata(latest = '0.7.0') {
  const release = { version: latest, name, dist: { integrity } };
  return { name, 'dist-tags': { latest }, versions: { [latest]: release } };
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
  await publishAndVerify(run);
  assert.equal(run.publish.mock.callCount(), 1);
  assert.equal(run.request.mock.callCount(), 1);
  assert.equal(run.now(), 300_000);
});

test('an identical published release is verified without touching the dist-tag', async (t) => {
  const run = registry(t, metadata('0.8.0'));
  await publishAndVerify(run);
  assert.equal(run.publish.mock.callCount(), 0);
  assert.equal(run.pack.mock.callCount(), 1);
});

test('an incomplete, conflicting or stale registry response prevents upload', async (t) => {
  for (const data of [
    {},
    { ...metadata(), name: 'unrelated' },
    { ...metadata(), versions: {} },
    metadata('0.8.1'),
    { ...metadata(), versions: { ...metadata().versions, '0.8.0': {} } },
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
    await assert.rejects(publishAndVerify({ ...run, version }), /stable/u);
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
