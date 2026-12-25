import { expect, test } from 'vitest';

import { fieldsOf, isText } from '#src/fields';

test.each([undefined, null, 'text', 5, true, []])('%j has no fields', (value) => {
  expect(fieldsOf(value)['type']).toBeUndefined();
});

test('a value is not copied: a frame can post one that is too large for that', () => {
  const large = new Proxy(
    { type: 'logged_out' },
    {
      ownKeys: () => {
        throw new RangeError('Too many properties to enumerate');
      },
    },
  );

  expect(fieldsOf(large)['type']).toBe('logged_out');
});

test('a text is a string that is not empty', () => {
  expect(['text', '', 5, null, undefined, ['text']].filter((value) => isText(value))).toEqual([
    'text',
  ]);
});
