// The notify job of js_sdk_publish.yaml runs this after every release attempt.
// The publish job also verifies npm's download. A failure can follow a successful upload.
import {
  contextBlock,
  ended,
  type Env,
  escapeMrkdwn,
  header,
  InputError,
  type Io,
  jobResult,
  matching,
  type Message,
  processIo,
  required,
  runContext,
  runStep,
  section,
  type SlackPayload,
} from '#scripts/slack';

export const SECRET_NAME = 'PERMITIO_RND_SLACK_WEBHOOK_URL';
const PACKAGE = '@permitio/permit-js';
const REGISTRY_URL = `https://www.npmjs.com/package/${PACKAGE}`;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
export const RELEASE_JOBS = [
  { name: 'Release candidate', variable: 'CANDIDATE_RESULT' },
  { name: 'Publish to npm', variable: 'PUBLISH_RESULT' },
] as const;

/** Build the release announcement or list the gates that prevented completion. */
export function buildReleasePayload(env: Env): SlackPayload {
  const context = runContext(env);
  const tag = required(env, 'RELEASE_TAG');
  const url = required(env, 'RELEASE_URL');
  const releaseUrl = new URL(`${context.repoUrl}/releases/tag/`);
  if (!url.startsWith(releaseUrl.href) || /[\s<>|&]/.test(url)) {
    throw new InputError('RELEASE_URL must link to a release in this repository.');
  }
  const title = escapeMrkdwn(env['RELEASE_NAME'] || tag, 150) || 'View release';
  const link = `<${url}|${title}>`;
  const jobs = RELEASE_JOBS.map(({ name, variable }) => ({
    name,
    result: jobResult(env, variable),
  }));
  const failed = jobs.filter(({ result }) => result !== 'success');
  if (failed.length > 0) {
    const reason = failed.map(({ name, result }) => `${name} ${ended(result)}`).join('. ');
    const lines = jobs.map(
      ({ name, result }) =>
        `${result === 'success' ? ':white_check_mark:' : ':x:'} ${name} ${ended(result)}`,
    );
    const publishStopped = failed.some(
      ({ name, result }) => name === 'Publish to npm' && result !== 'skipped',
    );
    const advice = publishStopped
      ? `\nCheck <${REGISTRY_URL}|npm> before retrying. Upload may have finished.`
      : '';
    return {
      text: `:x: Release failed for ${PACKAGE} ${escapeMrkdwn(tag)}. ${reason}.`,
      blocks: [
        header(`:x: Release failed for ${PACKAGE} ${tag}`),
        section(`${link}\n${lines.join('\n')}${advice}`),
        contextBlock(context),
      ],
      unfurl_links: false,
      unfurl_media: false,
    };
  }

  const version = matching(env, 'RELEASE_TAG', VERSION);
  if (matching(env, 'RELEASE_PRERELEASE', /^(?:true|false)$/) === 'true') {
    throw new InputError('Expected a stable release from the npm publish job.');
  }
  const npm = `<${REGISTRY_URL}/v/${version}|${PACKAGE} ${version}>`;
  return {
    text: `:rocket: ${PACKAGE} ${version} is available on npm.`,
    blocks: [section(`:rocket: *Stable release*\n${npm} · ${link}`), contextBlock(context)],
    unfurl_links: false,
    unfurl_media: false,
  };
}

/** Post only via the configured release webhook. See runStep for exit codes. */
export async function main(io: Io): Promise<number> {
  return runStep(io, async (): Promise<Message> => ({
    payload: buildReleasePayload(io.env),
    secretName: SECRET_NAME,
    what: 'the release outcome',
    notConfigured: `Set ${SECRET_NAME} to post release outcomes.`,
  }));
}

if (import.meta.main) {
  process.exitCode = await main(processIo());
}
