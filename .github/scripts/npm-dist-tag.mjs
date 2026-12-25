import { readFileSync } from 'node:fs';

// The npm dist-tag policy:
// - A stable x.y.z gets `latest`, the version that a plain `npm install` gives.
// - A release candidate x.y.z-rc.N gets `rc`. Other pre-releases are not published.
// - A version has to be newer than `latest`, and a candidate also newer than `rc`.
// - A version that npm already has keeps its dist-tag, because it is not published again.
const number = String.raw`(0|[1-9]\d*)`;
const format = new RegExp(String.raw`^${number}\.${number}\.${number}(?:-rc\.${number})?$`, 'u');

/**
 * Read a version that this package can have.
 *
 * @param {string} version The text to read.
 * @returns {object} Whether it is a candidate, and its numbers in order of precedence.
 * @throws If it is neither x.y.z nor x.y.z-rc.N.
 */
export function parseVersion(version) {
  const match = format.exec(version);
  if (!match) {
    throw new Error(`The version ${JSON.stringify(version)} is not x.y.z or x.y.z-rc.N.`);
  }
  const [, major, minor, patch, candidate] = match;
  return {
    candidate: candidate !== undefined,
    // A stable version is newer than all of its candidates.
    order: [major, minor, patch, candidate].map((part) => (part ? BigInt(part) : Infinity)),
  };
}

function newerThan(version, other) {
  const left = parseVersion(version).order;
  const right = parseVersion(other).order;
  for (const [index, part] of left.entries()) {
    if (part !== right[index]) return part > right[index];
  }
  return false;
}

/**
 * Require a GitHub release to agree with the version that was committed and reviewed.
 *
 * @param {object} release The committed version, the tag, and GitHub's pre-release mark as text.
 * @throws If the tag is another version, or the mark does not fit the version.
 */
export function checkRelease({ version, tag, prerelease }) {
  const { candidate } = parseVersion(version);
  if (tag !== version) {
    throw new Error(
      `The tag ${JSON.stringify(tag)} is not the version ${version} in package.json.`,
    );
  }
  if (prerelease !== String(candidate)) {
    throw new Error(`${candidate ? 'Mark' : 'Do not mark'} ${version} as a pre-release on GitHub.`);
  }
}

/**
 * Choose the dist-tag for a version that npm does not have yet.
 *
 * @param {object} release The version to publish and the current dist-tags of the package.
 * @returns {string} `latest` or `rc`.
 * @throws If a dist-tag would move back, or the current ones cannot be compared.
 */
export function chooseDistTag({ version, distTags }) {
  const { candidate } = parseVersion(version);
  const { latest, rc } = distTags;
  if (parseVersion(latest).candidate) {
    throw new Error(`The dist-tag latest is ${latest}, which is not a stable x.y.z version.`);
  }
  const tag = candidate ? 'rc' : 'latest';
  const current = candidate && rc !== undefined ? [latest, rc] : [latest];
  const blocking = current.find((other) => !newerThan(version, other));
  if (blocking) throw new Error(`Refusing to tag ${version} as ${tag}: ${blocking} is not older.`);
  return tag;
}

/**
 * Find the dist-tag of a version that npm already has.
 *
 * @param {object} release The published version and the current dist-tags of the package.
 * @returns {string} `latest` or `rc`, or `none` when a newer version has taken its dist-tag.
 */
export function publishedDistTag({ version, distTags }) {
  return ['latest', 'rc'].find((tag) => distTags[tag] === version) ?? 'none';
}

// Every run checks the committed version. A release also has to agree with it.
if (import.meta.main) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const { GITHUB_EVENT_NAME, RELEASE_TAG: tag, PRERELEASE: prerelease } = process.env;
  try {
    if (GITHUB_EVENT_NAME === 'release') checkRelease({ version, tag, prerelease });
    else parseVersion(version);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
