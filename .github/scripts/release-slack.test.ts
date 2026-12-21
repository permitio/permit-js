import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildReleasePayload, main, RELEASE_JOBS, SECRET_NAME } from '#scripts/release-slack';
import { ended, validatePayload } from '#scripts/slack';
import { posted, recordingIo, RUNNER_ENV, WEBHOOK } from '#scripts/slack-testing';

const ENV = {
  ...RUNNER_ENV,
  GITHUB_EVENT_NAME: 'release',
  GITHUB_REF_NAME: '1.2.3',
  [SECRET_NAME]: WEBHOOK,
  CANDIDATE_RESULT: 'success',
  PUBLISH_RESULT: 'success',
  RELEASE_TAG: '1.2.3',
  RELEASE_NAME: 'Test release',
  RELEASE_URL: `https://github.com/${RUNNER_ENV.GITHUB_REPOSITORY}/releases/tag/1.2.3`,
  RELEASE_PRERELEASE: 'false',
};

describe('release notifications', () => {
  it('links to the published npm version and GitHub release', async () => {
    const { io, recorded } = recordingIo(ENV);
    assert.equal(await main(io), 0);
    assert.deepEqual(
      recorded.calls.map((call) => call.url),
      [WEBHOOK],
    );
    const [message] = posted(recorded);
    assert.ok(message);
    assert.match(message.text, /@permitio\/permit-js 1\.2\.3 is available on npm/);
    const blocks = JSON.stringify(message.blocks);
    assert.ok(blocks.includes('https://www.npmjs.com/package/@permitio/permit-js/v/1.2.3'));
    assert.ok(blocks.includes(`<${ENV.RELEASE_URL}|Test release>`));
    assert.ok(blocks.includes('/actions/runs/42'));
  });

  for (const { name, variable } of RELEASE_JOBS) {
    for (const result of ['failure', 'cancelled', 'skipped'] as const) {
      it(`reports when ${name} ${ended(result)}`, () => {
        const message = buildReleasePayload({ ...ENV, [variable]: result });
        assert.deepEqual(validatePayload(message), message);
        assert.match(message.text, /Release failed/);
        assert.ok(JSON.stringify(message.blocks).includes(`:x: ${name} ${ended(result)}`));
        assert.equal(
          JSON.stringify(message.blocks).includes('Upload may have finished'),
          variable === 'PUBLISH_RESULT' && result !== 'skipped',
        );
      });
    }
  }

  it('handles untrusted names and a rejected tag without pinging the channel', () => {
    const message = buildReleasePayload({
      ...ENV,
      CANDIDATE_RESULT: 'failure',
      PUBLISH_RESULT: 'skipped',
      RELEASE_TAG: '<!channel>',
      RELEASE_NAME: '@here',
    });
    assert.deepEqual(validatePayload(message), message);
    assert.ok(message.text.includes('&lt;!channel&gt;'));
    assert.ok(!JSON.stringify(message.blocks).includes('@here'));
  });

  for (const [key, value] of [
    ['RELEASE_TAG', '1.01.2'],
    ['RELEASE_TAG', 'v1.2.3'],
    ['RELEASE_TAG', '1.2.3-rc.1'],
    ['RELEASE_URL', 'https://github.com/other/project/releases/tag/v1'],
    ['RELEASE_URL', `${ENV.RELEASE_URL}|foo>`],
    ['RELEASE_PRERELEASE', 'true'],
    ['RELEASE_PRERELEASE', ''],
    ['CANDIDATE_RESULT', ''],
    ['PUBLISH_RESULT', 'unknown'],
  ] as const) {
    it(`rejects invalid ${key}=${value}`, async () => {
      const { io, recorded } = recordingIo({ ...ENV, [key]: value });
      assert.equal(await main(io), 2);
      assert.equal(recorded.calls.length, 0);
    });
  }

  it('fails the notify step when Slack refuses the message', async () => {
    const { io, recorded } = recordingIo(ENV, [new Response('invalid_payload', { status: 400 })]);
    assert.equal(await main(io), 1);
    assert.ok(!recorded.lines.join('').includes(WEBHOOK));
  });
});
