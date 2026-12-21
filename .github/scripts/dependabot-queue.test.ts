import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function countQueue(input: unknown, status = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'dependabot-queue-'));
  try {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    writeFileSync(
      join(dir, 'gh'),
      '#!/usr/bin/env bash\nset -euo pipefail\necho "$PAGES"\nexit "$STATUS"\n',
      { mode: 0o755 },
    );
    const { status: code } = spawnSync('bash', [join(import.meta.dirname, 'dependabot-queue.sh')], {
      env: {
        PATH: `${dir}:${process.env['PATH']}`,
        PAGES: JSON.stringify(input),
        STATUS: String(status),
        GITHUB_REPOSITORY: 'example/sdk',
        GITHUB_OUTPUT: output,
      },
    });
    return { code, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('counts Dependabot across pages and reports the oldest age in whole days', () => {
  const pr = (days: number, login = 'dependabot[bot]') => ({
    user: { login },
    created_at: new Date(Date.now() - (days + 0.5) * 86_400_000).toISOString().split('.')[0] + 'Z',
  });
  assert.deepEqual(countQueue([[pr(1), pr(60, 'human')], [pr(8)]]), {
    code: 0,
    output: 'open=2\noldest_days=8\n',
  });
  assert.deepEqual(countQueue([[]]), { code: 0, output: 'open=0\noldest_days=\n' });
});

test('does not report a clean queue on GitHub or parsing failures', () => {
  for (const result of [countQueue([[]], 1), countQueue([]), countQueue({})]) {
    assert.notEqual(result.code, 0);
    assert.equal(result.output, '');
  }
});
