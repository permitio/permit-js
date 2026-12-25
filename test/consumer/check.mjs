import assert from 'node:assert/strict';
import { once } from 'node:events';

const instances = new Set();
for (const file of process.argv.slice(2)) {
  await import(`./${file}`);
  const { permit, ApproveError, ElementsError, LoginMethod } = globalThis.app;
  instances.add(permit);

  const envId = '0123456789abcdef0123456789abcdef';
  const address = permit.elements.elementUrl({ element: 'user-management', envId });
  assert.equal(new URL(address).origin, 'https://embed.permit.io');
  assert.equal(await permit.elements.logout(), false);
  // There is no page here. A caller that forgets to handle the error must still see it.
  const unhandled = once(process, 'unhandledRejection');
  void permit.elements.login({ loginUrl: 'https://app.example.com/login' });
  const [error] = await unhandled;
  assert.deepEqual([error.name, error.code], ['ElementsError', 'UNSUPPORTED_ENVIRONMENT']);
  assert.ok(new ApproveError('TIMEOUT', 'No answer') instanceof ElementsError);
  assert.equal(LoginMethod.cookie, 'cookie');
}
// The two formats in one app share a login.
assert.equal(instances.size, 1);
