import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { changedLines } from '#scripts/mutate.mjs';

/** Changes files on a branch, while its base changes another one, and gives the changed lines. */
function changes(before, after, { commit }) {
  const cwd = mkdtempSync(join(tmpdir(), 'mutate-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const write = (files) => {
    for (const [file, lines] of Object.entries(files)) {
      if (lines === null) rmSync(join(cwd, file));
      else writeFileSync(join(cwd, file), lines.map((line) => `${line}\n`).join(''));
    }
    git('add', '--all');
  };
  const save = () =>
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Test');
  try {
    git('init', '--quiet', '--initial-branch=base');
    // A developer's own settings must not change the answer.
    git('config', 'diff.mnemonicPrefix', 'true');
    git('config', 'color.ui', 'always');
    git('config', 'diff.external', 'false');
    mkdirSync(join(cwd, 'src'));
    write({ ...before, 'src/other.ts': ['1'] });
    save();
    git('branch', 'topic');
    write({ 'src/other.ts': ['2'] });
    save();
    git('checkout', '--quiet', 'topic');
    write(after);
    if (commit) save();
    return changedLines('base', cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('only the added and changed lines of the source are mutated', () => {
  const before = { 'src/a.ts': ['1', '2', '3', '4', '5'], 'src/gone.ts': ['x'], 'b.ts': ['1'] };
  const after = {
    'src/a.ts': ['1', 'two', '3', '5', '6', '7'],
    'src/new.ts': ['1', '2'],
    'src/gone.ts': null,
    'b.ts': ['one'],
  };
  for (const commit of [true, false]) {
    const ranges = changes(before, after, { commit });
    assert.deepEqual(ranges, ['src/a.ts:2-2', 'src/a.ts:5-6', 'src/new.ts:1-2']);
  }
});

test('a change that only deletes lines or files leaves nothing to mutate', () => {
  const before = { 'src/a.ts': ['1', '2'], 'src/b.ts': ['1'], 'README.md': ['1'] };
  for (const after of [{ 'src/a.ts': ['1'], 'src/b.ts': null }, { 'README.md': ['2'] }]) {
    assert.deepEqual(changes(before, after, { commit: true }), []);
  }
});

test('an unknown base stops the check instead of finding no changes', () => {
  assert.throws(() => changedLines('no-such-commit', '.'), /no-such-commit/u);
});
