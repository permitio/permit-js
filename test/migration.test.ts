import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { filesWithErrors } from '#test/support/samples';

const GUIDE = 'MIGRATION.md';
const SKILL = 'skills/permit-js-1-migration/SKILL.md';

interface Sample {
  readonly file: string;
  readonly code: string;
  readonly isOld: boolean;
}

interface Entry {
  readonly id: string;
  /** TypeScript reports the old code. Otherwise the reader has to look for the change. */
  readonly isFoundByCompiler: boolean;
  readonly samples: readonly Sample[];
}

/** The anchor that GitHub gives a heading. */
function anchorOf(heading: string): string {
  return heading
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, '')
    .replaceAll(' ', '-');
}

function readSamples(id: string, text: string): Sample[] {
  return [...text.matchAll(/^```ts\n(.*?)^```$/gmsu)].map(([, code = ''], index) => ({
    file: `${id}-${index}.ts`,
    code,
    isOld: code.startsWith('// Before (0.'),
  }));
}

function readEntries(guide: string): Entry[] {
  return guide.split(/^## /mu).flatMap((section) =>
    section
      .split(/^### /mu)
      .slice(1)
      .map((text) => {
        const heading = text.slice(0, text.indexOf('\n'));
        const id = heading.split(' ', 1).join('');
        return {
          id,
          isFoundByCompiler: section.startsWith('Changes that TypeScript finds'),
          samples: readSamples(id, text),
        };
      }),
  );
}

const guide = readFileSync(GUIDE, 'utf8');
const skill = readFileSync(SKILL, 'utf8');
const entries = readEntries(guide);
const ids = entries.map(({ id }) => id);
const anchors = [...guide.matchAll(/^##+ (.+)$/gmu)].map(([, heading = '']) => anchorOf(heading));
const broken = filesWithErrors(
  Object.fromEntries(
    entries.flatMap(({ samples }) => samples.map(({ file, code }) => [file, code])),
  ),
);

test('each entry has an id of its own', () => {
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((id) => !/^[ACETW][1-9]\d*$/u.test(id))).toEqual([]);
  expect(new Set(ids).size).toBe(ids.length);
});

test.each(entries)('$id: only the new code compiles without a change', (entry) => {
  const { samples, isFoundByCompiler } = entry;

  expect(samples.map(({ isOld }) => isOld)).toEqual([true, false]);
  expect(samples.map(({ file }) => broken.includes(file))).toEqual([isFoundByCompiler, false]);
});

test.each(['CHANGELOG.md', 'README.md', GUIDE, SKILL])('the guide has what %s links to', (file) => {
  const text = readFileSync(file, 'utf8');
  const links = text.matchAll(
    file === GUIDE
      ? /\[([^\]]+)\]\(#([^)\s]+)\)/gu
      : /\[([^\]]+)\]\([^)\s]*MIGRATION\.md#([^)\s]+)\)/gu,
  );
  const wrong = [...links].filter(
    ([, label = '', anchor = '']) =>
      !anchors.includes(anchor) ||
      (ids.includes(label) && !anchor.startsWith(`${label.toLowerCase()}--`)),
  );

  expect(wrong.map(([link]) => link)).toEqual([]);
});

test('the skill searches for the old code of each entry', () => {
  const searches = [...skill.matchAll(/^rg -n '([^']+)'(?: -i)? \. +# (.+)$/gmu)];
  const found = entries.filter(({ id, samples }) =>
    searches.some(
      ([, pattern = '', names = '']) =>
        names.split(', ').includes(id) &&
        samples.some(({ code, isOld }) => isOld && new RegExp(pattern, 'iu').test(code)),
    ),
  );

  expect(found.map(({ id }) => id)).toEqual(ids);
});

test('the guide, the skill and the source name no entry that is missing', () => {
  const sources = readdirSync('src').map((file) => readFileSync(join('src', file), 'utf8'));
  const named = [guide, skill, ...sources].flatMap(
    (text) => text.match(/\b[ACETW][1-9]\d?\b/gu) ?? [],
  );

  expect(named.filter((id) => !ids.includes(id))).toEqual([]);
});
