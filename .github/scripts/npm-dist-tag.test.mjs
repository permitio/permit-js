import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  checkRelease,
  chooseDistTag,
  parseVersion,
  publishedDistTag,
} from '#scripts/npm-dist-tag.mjs';

test('a stable version gets latest and a release candidate gets rc', () => {
  for (const [version, distTags, tag] of [
    ['0.8.0', { latest: '0.7.0', next: '0.5.4' }, 'latest'],
    ['0.10.0', { latest: '0.9.1' }, 'latest'],
    ['0.8.0', { latest: '0.7.0', rc: '0.8.0-rc.2' }, 'latest'],
    ['0.8.1', { latest: '0.8.0', rc: '1.0.0-rc.1' }, 'latest'],
    ['0.8.0-rc.1', { latest: '0.7.0' }, 'rc'],
    ['0.8.0-rc.10', { latest: '0.7.0', rc: '0.8.0-rc.9' }, 'rc'],
    ['1.0.0-rc.1', { latest: '0.8.0', rc: '0.8.0-rc.1' }, 'rc'],
  ]) {
    assert.equal(chooseDistTag({ version, distTags }), tag, version);
  }
});

test('no dist-tag moves back to an older version', () => {
  for (const [version, distTags, newer] of [
    ['0.6.1', { latest: '0.7.0' }, '0.7.0'],
    ['0.9.0', { latest: '0.10.0' }, '0.10.0'],
    ['0.7.0', { latest: '0.7.0' }, '0.7.0'],
    ['0.8.0-rc.1', { latest: '0.8.0' }, '0.8.0'],
    ['0.8.0-rc.9', { latest: '0.7.0', rc: '0.8.0-rc.10' }, '0.8.0-rc.10'],
    ['0.8.1-rc.1', { latest: '0.8.0', rc: '1.0.0-rc.1' }, '1.0.0-rc.1'],
  ]) {
    assert.throws(() => chooseDistTag({ version, distTags }), {
      message: new RegExp(`Refusing to tag ${version} .* ${newer} is not older`, 'u'),
    });
  }
});

test('missing or unknown dist-tags are not taken for older ones', () => {
  for (const distTags of [
    {},
    { latest: 'next' },
    { latest: '0.7.0-rc.1' },
    { latest: '0.7.0', rc: '0.8.0-beta.1' },
    { latest: '0.7.0', rc: null },
  ]) {
    assert.throws(() => chooseDistTag({ version: '0.8.0-rc.1', distTags }), /x\.y\.z/u);
  }
});

test('a published version reports the dist-tag it still has', () => {
  for (const [version, distTags, tag] of [
    ['0.8.0', { latest: '0.8.0', rc: '0.8.0-rc.1' }, 'latest'],
    ['0.8.0-rc.1', { latest: '0.8.0', rc: '0.8.0-rc.1' }, 'rc'],
    ['0.8.0', { latest: '0.8.1' }, 'none'],
    ['0.8.0-rc.1', { latest: '0.7.0', rc: '0.8.0-rc.2' }, 'none'],
  ]) {
    assert.equal(publishedDistTag({ version, distTags }), tag, version);
  }
});

test('a release names the committed version and marks only candidates as pre-releases', () => {
  checkRelease({ version: '0.8.0', tag: '0.8.0', prerelease: 'false' });
  checkRelease({ version: '0.8.0-rc.1', tag: '0.8.0-rc.1', prerelease: 'true' });
  for (const tag of ['0.8.1', '0.7.0', 'v0.8.0', '0.8.0-rc.1', '0.8.0\n', '', undefined]) {
    assert.throws(
      () => checkRelease({ version: '0.8.0', tag, prerelease: 'false' }),
      /not the version 0\.8\.0 in package\.json/u,
    );
  }
  for (const prerelease of ['false', '', undefined]) {
    assert.throws(
      () => checkRelease({ version: '0.8.0-rc.1', tag: '0.8.0-rc.1', prerelease }),
      /Mark 0\.8\.0-rc\.1 as a pre-release/u,
    );
  }
  for (const prerelease of ['true', '', undefined]) {
    assert.throws(
      () => checkRelease({ version: '0.8.0', tag: '0.8.0', prerelease }),
      /Do not mark 0\.8\.0 as a pre-release/u,
    );
  }
});

test('only x.y.z and x.y.z-rc.N are versions', () => {
  for (const version of [
    'v0.8.0',
    '0.8',
    '00.8.0',
    '0.8.0\n',
    '0.8.0-rc',
    '0.8.0-rc1',
    '0.8.0-rc.01',
    '0.8.0-RC.1',
    '0.8.0-beta.1',
    '0.8.0-rc.1.2',
    '0.8.0+build',
    '',
    undefined,
  ]) {
    assert.throws(() => parseVersion(version), /x\.y\.z/u, String(version));
  }
});
