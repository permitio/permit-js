import { execFileSync } from 'node:child_process';

import { Stryker } from '@stryker-mutator/core';

/**
 * Find the lines of src that are new or different since the current branch left `base`.
 * Leaves out a file that is not in the git index yet.
 *
 * @param {string} base A branch or commit.
 * @param {string} [cwd] The repository.
 * @returns {string[]} Ranges as Stryker reads them, for example `src/login.ts:3-9`.
 */
export function changedLines(base, cwd) {
  const options = ['--unified=0', '--no-color', '--no-ext-diff', '--dst-prefix=b/', '--merge-base'];
  const diff = execFileSync('git', ['diff', ...options, base, '--', 'src'], {
    cwd,
    encoding: 'utf8',
  });
  let file;
  return diff.split('\n').flatMap((line) => {
    file = /^\+\+\+ b\/(?<name>.+)$/u.exec(line)?.groups.name ?? file;
    const hunk = /^@@ \S+ \+(?<first>\d+)(?:,(?<count>\d+))? @@/u.exec(line)?.groups;
    if (!hunk || hunk.count === '0') return [];
    const first = Number(hunk.first);
    return [`${file}:${first}-${first + Number(hunk.count ?? 1) - 1}`];
  });
}

if (import.meta.main) {
  const [base = 'origin/main'] = process.argv.slice(2);
  const mutate = changedLines(base);
  if (mutate.length === 0) {
    console.log(`No line of src is new since ${base}.`);
  } else {
    const stryker = new Stryker({
      mutate,
      testRunner: 'vitest',
      plugins: ['@stryker-mutator/vitest-runner'],
      // Stryker 10.1 reads a tsconfig with a function that TypeScript 7 no longer has.
      tsconfigFile: 'none.json',
      concurrency: 2,
      reporters: ['clear-text'],
      clearTextReporter: { logTests: false },
      thresholds: { high: 90, low: 80, break: 80 },
    });
    await stryker.runMutationTest();
  }
}
