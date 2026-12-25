import { expect, test } from 'vitest';

import { ENV_ID } from '#test/support/page';

// In a file of its own: this can't be undone. A server or a worker can do it, a page can't.
Object.preventExtensions(globalThis);

test('the package works where globalThis takes no new property', async () => {
  const { default: permit } = await import('#src/index');

  expect(permit.elements.isConnected).toBe(false);
  expect(permit.elements.elementUrl({ element: 'users', envId: ENV_ID })).toBe(
    `https://embed.permit.io/users?envId=${ENV_ID}`,
  );
});
