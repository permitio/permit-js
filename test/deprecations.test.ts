import { afterEach, beforeEach, expect, type MockInstance, test, vi } from 'vitest';

import type { ApproveInterface, LoginInterface } from '#src/types';

const ENV_ID = '0123456789abcdef0123456789abcdef';
const PREFIX = '[@permitio/permit-js]';

let warn: MockInstance;

// As a page that has just loaded the package: a warning is written once per page.
async function loadPage() {
  vi.resetModules();
  const { default: permit, LoginMethod } = await import('#src/index');
  const login: LoginInterface = {
    loginMethod: LoginMethod.frontendOnly,
    userJwt: 'example-test-jwt',
    tenant: 'acme',
    envId: ENV_ID,
  };
  const approve: ApproveInterface = {
    inviteCode: 'invite',
    email: 'invitee@example.com',
    token: 'example-test-token',
    envId: ENV_ID,
  };
  return { permit, LoginMethod, login, approve };
}

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ detail: 'no' }, { status: 403 }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('calls without a deprecated name warn about nothing', async () => {
  const { permit, login, approve } = await loadPage();
  const unset = { userKeyClaim: undefined, user_key_claim: undefined, attributes: undefined };

  for (const extra of [{}, unset] as object[]) {
    await expect(permit.elements.login({ ...login, ...extra })).rejects.toThrow();
    await expect(permit.elements.approve({ ...approve, ...extra })).rejects.toThrow();
  }
  await permit.elements.logout();

  expect(warn).not.toHaveBeenCalled();
});

test('permit.proxy warns once, when getProxy() is called', async () => {
  const { permit } = await loadPage();
  const options = { proxyId: 'proxy', token: 'example-test-token' };

  permit.proxy.getProxy(options);
  permit.proxy.getProxy(options);

  expect(warn.mock.calls).toEqual([
    [
      `${PREFIX} permit.proxy is deprecated and will be removed in 1.0: its service no longer ` +
        'exists.',
    ],
  ]);
});

test('userKeyClaim warns once, whatever the login method', async () => {
  const { permit, LoginMethod, login } = await loadPage();
  const options = { ...login, userKeyClaim: 'email' };
  const cookie = { ...options, loginMethod: LoginMethod.cookie };

  await expect(permit.elements.login(cookie)).rejects.toThrow('loginUrl must be defined');
  expect(warn).toHaveBeenCalledTimes(1);
  await expect(permit.elements.login(options)).rejects.toThrow();

  expect(warn.mock.calls).toEqual([
    [
      `${PREFIX} userKeyClaim is deprecated and will be removed in 1.0: Permit reads the claim ` +
        "from the environment's JWKS settings. Delete the option.",
    ],
  ]);
});

test('user_key_claim and attributes warn once each', async () => {
  const { permit, approve } = await loadPage();
  const options = { ...approve, user_key_claim: 'sub', attributes: {} };

  await expect(permit.elements.approve(options)).rejects.toThrow();
  await expect(permit.elements.approve(options)).rejects.toThrow();

  expect(warn.mock.calls).toEqual([
    [
      `${PREFIX} user_key_claim is deprecated and will be removed in 1.0: Permit reads the claim ` +
        "from the environment's JWKS settings. Delete the option.",
    ],
    [
      `${PREFIX} attributes is deprecated and will be removed in 1.0: it is not applied. Set ` +
        'user attributes from your backend.',
    ],
  ]);
});

test('login() while connected sends nothing and warns once', async () => {
  const { permit, login } = await loadPage();
  Object.assign(permit.elements, { isConnected: true });

  await expect(permit.elements.login(login)).resolves.toBe(true);
  await expect(permit.elements.login({ ...login, tenant: 'other' })).resolves.toBe(true);

  expect(fetch).not.toHaveBeenCalled();
  expect(warn.mock.calls).toEqual([
    [
      `${PREFIX} login() did nothing: this page is already connected. Call logout() before ` +
        'another user or tenant logs in.',
    ],
  ]);
});
