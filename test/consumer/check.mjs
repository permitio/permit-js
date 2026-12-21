import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';

import permit, { ApproveError, LoginMethod } from '@permitio/permit-js';

const common = createRequire(import.meta.url)('@permitio/permit-js');
assert.equal(common.LoginMethod.cookie, LoginMethod.cookie);
for (const sdk of [permit, common.default]) {
  assert.equal(await sdk.elements.logout(), false);
  assert.equal(typeof sdk.proxy.getProxy, 'function');
}
assert.equal(new ApproveError(400).status, 400);
assert.equal(new common.ApproveError(401).status, 401);

// A caller that forgets to handle login or logout errors must still see those errors.
const unhandled = new Set();
process.on('unhandledRejection', (_error, promise) => unhandled.add(promise));
const login = permit.elements.login({ loginMethod: LoginMethod.cookie });
const logout = permit.elements.logout('https://app.example.com/logout');
await setImmediate();
assert.ok(unhandled.has(login));
assert.ok(unhandled.has(logout));
