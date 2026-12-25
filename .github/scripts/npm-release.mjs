import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { chooseDistTag, parseVersion, publishedDistTag } from '#scripts/npm-dist-tag.mjs';

const npm = promisify(execFile);
const registry = 'https://registry.npmjs.org';
const packageName = '@permitio/permit-js';

async function lookUp(version, bytes, request) {
  const response = await request(`${registry}/@permitio%2fpermit-js?write=true`, {
    signal: AbortSignal.timeout(60_000),
    redirect: 'error',
    cache: 'no-store',
  });
  if (response.status !== 200) {
    throw new Error(`Cannot check ${packageName} on npm (HTTP ${response.status}).`);
  }
  const metadata = await response.json();
  const releases = metadata?.versions;
  const distTags = metadata?.['dist-tags'];
  const latest = distTags?.latest;
  if (
    metadata?.name !== packageName ||
    !latest ||
    releases?.[latest]?.version !== latest ||
    releases[latest].name !== packageName
  ) {
    throw new Error('Incomplete npm metadata. Cannot decide whether to publish.');
  }
  if (Object.hasOwn(releases, version)) {
    const release = releases[version];
    const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    if (
      release?.name !== packageName ||
      release.version !== version ||
      release.dist?.integrity !== integrity
    ) {
      throw new Error(`Conflicting registry data for ${packageName}@${version}.`);
    }
    return { published: true, tag: publishedDistTag({ version, distTags }) };
  }
  return { published: false, tag: chooseDistTag({ version, distTags }) };
}

async function download(version, timeout) {
  const cwd = await mkdtemp(join(tmpdir(), 'sdk-verify-'));
  try {
    const { stdout } = await npm(
      'npm',
      [
        'pack',
        `${packageName}@${version}`,
        '--json',
        '--ignore-scripts',
        '--prefer-online',
        '--fetch-retries=0',
        '--color=false',
        '--registry',
        registry,
        '--cache',
        join(cwd, '.cache'),
      ],
      { cwd, timeout, killSignal: 'SIGKILL' },
    );
    const [packed] = JSON.parse(stdout);
    const filename = `permitio-permit-js-${version}.tgz`;
    if (packed?.filename !== filename) throw new Error('Unexpected npm download filename.');
    return await readFile(join(cwd, filename));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function transient(error) {
  const code = /^npm error code (\S+)$/mu.exec(error.stderr)?.[1] ?? error.code;
  return (
    error.killed ||
    /^(?:ETARGET|E404|E429|E5\d\d)$/u.test(code) ||
    /^(?:ECONNRESET|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|ERR_SOCKET_TIMEOUT)$/u.test(code)
  );
}

function upload(tag) {
  execFileSync(
    'npm',
    [
      'publish',
      'permit-js.tgz',
      '--ignore-scripts',
      '--access',
      'public',
      '--provenance',
      '--tag',
      tag,
      '--registry',
      registry,
    ],
    { stdio: 'inherit', timeout: 15 * 60_000 },
  );
}

/**
 * Upload an absent release once and independently verify what consumers download.
 *
 * @param {object} options Tested bytes, their version, and optional I/O for offline tests.
 * @returns {Promise<string>} The npm dist-tag of the version, or `none` if a newer one has it.
 * @throws If registry identity, integrity, availability or release order cannot be verified.
 */
export async function publishAndVerify({
  version,
  bytes,
  request = fetch,
  publish = upload,
  pack = download,
  now = Date.now,
  wait = sleep,
}) {
  parseVersion(version);
  const { published, tag } = await lookUp(version, bytes, request);
  if (!published) await publish(tag);
  const deadline = now() + 600_000;
  while (now() < deadline) {
    const timeout = Math.min(60_000, deadline - now());
    if (timeout <= 0) break;
    try {
      const downloaded = await pack(version, timeout);
      if (!bytes.equals(downloaded)) throw new Error(`Downloaded bytes differ for ${version}.`);
      return tag;
    } catch (error) {
      if (!transient(error)) throw error;
      const delay = Math.min(15_000, deadline - now());
      if (delay > 0) await wait(delay);
    }
  }
  throw new Error(
    `npm did not serve ${packageName}@${version} within 10 minutes. Re-run failed jobs to verify.`,
  );
}

if (import.meta.main) {
  const bytes = await readFile('permit-js.tgz');
  const { name, version } = JSON.parse(
    execFileSync('tar', ['-xOzf', 'permit-js.tgz', 'package/package.json'], { encoding: 'utf8' }),
  );
  if (name !== packageName || version !== process.env.RELEASE_TAG) {
    throw new Error('The tested archive does not match the package name and release tag.');
  }
  const tag = await publishAndVerify({ version, bytes });
  appendFileSync(process.env.GITHUB_OUTPUT, `npm-tag=${tag}\n`);
  console.log(`Verified ${name}@${version} (npm tag: ${tag}) against the tested archive.`);
}
