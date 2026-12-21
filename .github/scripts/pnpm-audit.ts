import { InputError } from '#scripts/slack';

const severityOrder = ['critical', 'high', 'moderate', 'low', 'info'] as const;

export interface Finding {
  readonly severity: (typeof severityOrder)[number];
  readonly name: string;
  readonly id: string;
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError('Invalid pnpm audit JSON structure.');
  }
  return value as Record<string, unknown>;
}

function finding(value: unknown): Finding {
  const item = object(value);
  const severity = severityOrder.find((level) => level === item['severity']);
  const name = item['module_name'];
  const id = item['github_advisory_id'] ?? item['id'];
  if (
    !severity ||
    typeof name !== 'string' ||
    !name.trim() ||
    !((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id))
  ) {
    throw new InputError('Incomplete pnpm audit advisory.');
  }
  return { severity, name, id: String(id) };
}

/**
 * Validate the combined lockfile and consumer report emitted by audit.mjs.
 * Each advisory contributes to exactly one severity count.
 */
export function parseAudit(data: unknown): Finding[] {
  const report = object(data);
  const metadata = object(report['metadata']);
  const total = metadata['totalDependencies'];
  if ('error' in report || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 1) {
    throw new InputError('The pnpm audit report does not confirm a completed scan.');
  }
  const counts = object(metadata['vulnerabilities']);
  const findings = Object.values(object(report['advisories'])).map(finding);
  for (const level of severityOrder) {
    const count = counts[level];
    const described = findings.filter((item) => item.severity === level).length;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count !== described) {
      throw new InputError('Inconsistent pnpm audit severity counts.');
    }
  }
  return findings.toSorted(
    (a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity),
  );
}
