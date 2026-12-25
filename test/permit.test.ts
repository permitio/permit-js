import { beforeEach, expect, test, vi } from 'vitest';

import manifest from '#package.json' with { type: 'json' };

const NAME = Symbol.for(`@permitio/permit-js@${manifest.version}`);

// A second copy of the package, as another bundle on the page would load it.
async function loadCopy() {
  vi.resetModules();
  return import('#src/index');
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, NAME);
});

test('the package exports the four values of 1.0', async () => {
  const copy = await loadCopy();

  expect(Object.keys(copy).toSorted()).toEqual([
    'ApproveError',
    'ElementsError',
    'LoginMethod',
    'default',
  ]);
  expect(copy.LoginMethod).toEqual({
    cookie: 'cookie',
    bearer: 'bearer',
    header: 'header',
    frontendOnly: 'frontendOnly',
    supportsPrivateBrowser: 'supportsPrivateBrowser',
  });
});

test('permit has only elements, with the calls of 1.0', async () => {
  const { default: permit } = await loadCopy();

  expect(Object.keys(permit)).toEqual(['elements']);
  expect(Object.keys(permit.elements).toSorted()).toEqual([
    'approve',
    'elementUrl',
    'isConnected',
    'login',
    'logout',
    'mount',
  ]);
  expect(permit.elements.isConnected).toBe(false);
});

test('two copies of one version share one instance', async () => {
  const [first, second] = [await loadCopy(), await loadCopy()];

  expect(second.ElementsError).not.toBe(first.ElementsError);
  expect(second.default).toBe(first.default);
});

test('copies of two versions share nothing', async () => {
  const { default: permit } = await loadCopy();
  vi.doMock('#package.json', () => ({ default: { version: '0.0.1' } }));
  const { default: other } = await loadCopy();
  vi.doUnmock('#package.json');

  expect(other).not.toBe(permit);
  expect(other.elements).not.toBe(permit.elements);
});
