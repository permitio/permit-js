import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Permit } from '#src/types';

let page: { _permit?: unknown };

beforeEach(() => {
  page = {};
  vi.stubGlobal('window', page);
});

afterEach(() => {
  vi.doUnmock('#package.json');
  vi.unstubAllGlobals();
});

/** Loads a copy of the package into the page, as another bundle would. */
async function loadCopy(version?: string): Promise<Permit> {
  vi.resetModules();
  if (version === undefined) vi.doUnmock('#package.json');
  else vi.doMock('#package.json', () => ({ default: { version } }));
  return (await import('#src/index')).default;
}

test('copies of one version share an instance', async () => {
  const first = await loadCopy();
  expect(page._permit).toBe(first);
  expect(await loadCopy()).toBe(first);
});

test('a copy uses an instance of its own version only, and leaves it on the page', async () => {
  const [candidate, other] = [await loadCopy('0.8.0-rc.1'), await loadCopy('0.8.0-rc.2')];
  expect(other).not.toBe(candidate);
  expect(other.elements).not.toBe(candidate.elements);
  expect(page._permit).toBe(other);
  expect(await loadCopy('0.8.0-rc.2')).toBe(other);
});

test.each([
  ['an instance that names no version', { elements: { login: () => {} }, proxy: {} }],
  ['a value that is no instance', '0.8.0'],
  ['null', null],
])('%s on the page is replaced', async (_name, value) => {
  page._permit = value;
  const permit = await loadCopy();
  expect(permit).not.toBe(value);
  expect(permit.elements.login).toBeInstanceOf(Function);
  expect(page._permit).toBe(permit);
});

test('the version is not among the names of the instance', async () => {
  const permit = await loadCopy();
  expect(Object.keys(permit)).toEqual(['elements', 'proxy']);
  expect(Object.getOwnPropertyNames(permit).toSorted()).toEqual([
    'ApproveError',
    'LoginMethod',
    'default',
    'elements',
    'proxy',
  ]);
  expect({ ...permit }).toEqual({ elements: permit.elements, proxy: permit.proxy });
});
