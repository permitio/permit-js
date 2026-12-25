import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const levels = ['info', 'low', 'moderate', 'high', 'critical'];

/**
 * Read the result of `pnpm audit --json` without treating missing evidence as a clean scan.
 *
 * @param {object} scan The process status and the decoded pnpm JSON.
 * @returns {object} The report that the weekly Slack message reads.
 */
export function readScan({ status, report }) {
  const count = report?.metadata?.totalDependencies;
  const advisories = report?.advisories;
  const totals = report?.metadata?.vulnerabilities;
  if (
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    report.error ||
    !advisories ||
    typeof advisories !== 'object' ||
    Array.isArray(advisories)
  ) {
    throw new Error('pnpm audit did not return a package inventory.');
  }
  const issues = Object.values(advisories);
  if (
    issues.some((issue) => !levels.includes(issue.severity) || !issue.module_name || !issue.url)
  ) {
    throw new Error('pnpm audit returned an incomplete finding.');
  }
  if (status !== (issues.length > 0 ? 1 : 0)) {
    throw new Error('pnpm audit exit status disagrees with its report.');
  }
  const vulnerabilities = {};
  for (const level of levels) {
    const found = issues.filter(({ severity }) => severity === level).length;
    const n = totals?.[level];
    if (!Number.isSafeInteger(n) || n < 0 || n > 0 !== found > 0) {
      throw new Error(`Invalid ${level} count in pnpm audit.`);
    }
    vulnerabilities[level] = found;
  }
  return { advisories, metadata: { totalDependencies: count, vulnerabilities } };
}

if (import.meta.main) {
  try {
    const { error, status, stdout } = spawnSync('pnpm', ['audit', '--json'], { encoding: 'utf8' });
    if (error) throw error;
    const report = readScan({ status, report: JSON.parse(stdout) });
    const { totalDependencies, vulnerabilities } = report.metadata;
    console.log(`Audited ${totalDependencies} dependencies.`, vulnerabilities);
    if (process.argv[2] === '--report') {
      writeFileSync(process.argv[3], JSON.stringify(report));
    } else if (status === 1) {
      console.error('::error::Dependency advisories found. Inspect pnpm audit.');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('Dependency scan did not complete:', error.message);
    process.exitCode = 2;
  }
}
