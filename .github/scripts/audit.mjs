import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const levels = ['info', 'low', 'moderate', 'high', 'critical'];

/**
 * Combine unique pnpm advisories without treating missing evidence as a clean scan.
 *
 * @param {object[]} scans Each result contains the process status and decoded pnpm JSON.
 * @returns {object} The combined report that the weekly Slack message reads.
 */
export function combine(scans) {
  const advisories = Object.create(null);
  const vulnerabilities = Object.fromEntries(levels.map((level) => [level, 0]));
  let totalDependencies = 0;
  for (const { status, report } of scans) {
    const count = report?.metadata?.totalDependencies;
    const findings = report?.advisories;
    const totals = report?.metadata?.vulnerabilities;
    if (
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      report.error ||
      !findings ||
      typeof findings !== 'object' ||
      Array.isArray(findings)
    ) {
      throw new Error('pnpm audit did not return a package inventory.');
    }
    totalDependencies += count;
    const entries = Object.entries(findings);
    for (const level of levels) {
      const n = totals?.[level];
      const found = entries.some(([, advisory]) => advisory.severity === level);
      if (!Number.isSafeInteger(n) || n < 0 || n > 0 !== found) {
        throw new Error(`Invalid ${level} count in pnpm audit.`);
      }
    }
    if (status !== (entries.length > 0 ? 1 : 0)) {
      throw new Error('pnpm audit exit status disagrees with its report.');
    }
    for (const [key, issue] of entries) {
      if (!levels.includes(issue.severity) || !issue.module_name || !issue.url) {
        throw new Error('pnpm audit returned an incomplete finding.');
      }
      if (!Object.hasOwn(advisories, key)) {
        advisories[key] = issue;
        vulnerabilities[issue.severity]++;
      } else if (
        advisories[key].severity !== issue.severity ||
        advisories[key].module_name !== issue.module_name
      ) {
        throw new Error('Conflicting audit findings for the same advisory.');
      }
    }
  }
  if (!totalDependencies) throw new Error('No dependencies audited.');
  return { advisories, metadata: { totalDependencies, vulnerabilities } };
}

function audit(cwd) {
  const result = spawnSync('pnpm', ['audit', '--json'], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  return { status: result.status, report: JSON.parse(result.stdout) };
}

function checkDependencies() {
  const locked = audit(process.cwd());
  const { dependencies = {}, packageManager } = JSON.parse(readFileSync('package.json', 'utf8'));
  // Exact direct pins make the runtime floor and ceiling equal. A consumer still resolves
  // transitive dependencies afresh, without our development tools or workspace overrides.
  const pins = Object.values(dependencies);
  if (pins.some((spec) => !/^\d+\.\d+\.\d+$/u.test(spec))) {
    throw new Error('The runtime audit requires exact direct dependencies.');
  }
  // Without runtime dependencies a consumer resolves nothing besides the package itself.
  if (pins.length === 0) return combine([locked]);
  const cwd = mkdtempSync(join(tmpdir(), 'permit-js-consumer-'));
  try {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ dependencies, packageManager }));
    writeFileSync(
      join(cwd, 'pnpm-workspace.yaml'),
      'minimumReleaseAge: 1440\nignoreScripts: true\n',
    );
    execFileSync(
      'pnpm',
      ['install', '--lockfile-only', '--ignore-scripts', '--no-frozen-lockfile'],
      { cwd, stdio: 'inherit' },
    );
    return combine([locked, audit(cwd)]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const report = checkDependencies();
    const { totalDependencies, vulnerabilities } = report.metadata;
    console.log(`Audited ${totalDependencies} dependencies.`, vulnerabilities);
    if (process.argv[2] === '--report') {
      writeFileSync(process.argv[3], JSON.stringify(report));
    } else if (Object.keys(report.advisories).length > 0) {
      console.error('::error::Dependency advisories found. Inspect pnpm audit and consumer pins.');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('Dependency scan did not complete:', error.message);
    process.exitCode = 2;
  }
}
