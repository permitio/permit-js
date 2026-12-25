import { describe, expect, test } from 'vitest';

import {
  type ApproveOptions,
  type ElementOptions,
  ElementsError,
  LoginMethod,
  type LoginOptions,
} from '#src/index';
import { checkApprove, checkElement, checkLogin } from '#src/options';
import { ENV_ID } from '#test/support/page';

// `pnpm typecheck` fails when a value below doesn't compile, and when one under @ts-expect-error
// does. Vitest checks that the run time agrees with the compiler.

const loginUrl = '/login';
const embedUrl: string | undefined = undefined;
const permitApiUrl: string | undefined = undefined;
const headers = { 'X-Auth': 'HEADER' };
const jwt = { userJwt: 'JWT', envId: ENV_ID, tenant: 'acme' };
const invite: ApproveOptions = {
  inviteCode: 'code',
  email: 'a@example.com',
  token: 'JWT',
  envId: ENV_ID,
};

describe('logins that compile', () => {
  const logins: LoginOptions[] = [
    { loginUrl },
    { loginUrl, tenant: 'acme', permitApiUrl, embedUrl },
    { loginMethod: LoginMethod.cookie, loginUrl },
    { loginMethod: LoginMethod.bearer, loginUrl, token: 'TOKEN', tenant: 'acme' },
    { loginMethod: LoginMethod.header, loginUrl, headers, tenant: 'acme' },
    { loginMethod: LoginMethod.frontendOnly, ...jwt, permitApiUrl },
    { loginMethod: LoginMethod.supportsPrivateBrowser, loginUrl, tenant: 'acme', embedUrl },
    { loginMethod: LoginMethod.supportsPrivateBrowser, loginUrl, token: 'TOKEN' },
    { loginMethod: LoginMethod.supportsPrivateBrowser, loginUrl, headers },
    { loginMethod: 'bearer', loginUrl, token: 'TOKEN' },
  ];

  test.each(logins)('%j', (options) => {
    expect(checkLogin(options)).toMatchObject(options);
  });
});

describe('logins that do not compile', () => {
  const url = 'https://embed.example.com';
  const logins: LoginOptions[] = [
    // @ts-expect-error -- A cookie login needs a loginUrl.
    { loginMethod: LoginMethod.cookie },
    // @ts-expect-error -- Without a loginMethod it is a cookie login.
    { tenant: 'acme' },
    // @ts-expect-error -- A bearer login needs a token.
    { loginMethod: LoginMethod.bearer, loginUrl },
    // @ts-expect-error -- A header login needs headers.
    { loginMethod: LoginMethod.header, loginUrl },
    // @ts-expect-error -- A frontendOnly login needs a tenant.
    { loginMethod: LoginMethod.frontendOnly, userJwt: 'JWT', envId: ENV_ID },
    // @ts-expect-error -- It needs an envId.
    { loginMethod: LoginMethod.frontendOnly, userJwt: 'JWT', tenant: 'acme' },
    // @ts-expect-error -- It needs a userJwt.
    { loginMethod: LoginMethod.frontendOnly, envId: ENV_ID, tenant: 'acme' },
    // @ts-expect-error -- It has no login route.
    { loginMethod: LoginMethod.frontendOnly, ...jwt, loginUrl },
    // @ts-expect-error -- The token is for a bearer login.
    { loginMethod: LoginMethod.cookie, loginUrl, token: 'TOKEN' },
    // @ts-expect-error -- The headers are for a header login.
    { loginMethod: LoginMethod.bearer, loginUrl, token: 'TOKEN', headers },
    // @ts-expect-error -- The JWT is for a frontendOnly login.
    { loginMethod: LoginMethod.cookie, loginUrl, userJwt: 'JWT' },
    // @ts-expect-error -- Without a loginMethod it is a cookie login.
    { loginUrl, token: 'TOKEN' },
    // @ts-expect-error -- The compiler finds that in a spread too.
    { loginUrl, ...(url === '' ? {} : { headers }) },
    // @ts-expect-error -- And without a login route.
    { loginUrl, ...jwt },
    // @ts-expect-error -- There is no such method.
    { loginMethod: 'basic', loginUrl },
    // @ts-expect-error -- null is not undefined.
    { loginUrl, tenant: null },
    // @ts-expect-error -- userKeyClaim was removed.
    { loginMethod: LoginMethod.frontendOnly, ...jwt, userKeyClaim: 'sub' },
    // @ts-expect-error -- trustedOrigins was removed.
    { loginUrl, trustedOrigins: [url] },
    // @ts-expect-error -- elementIframeUrl was removed.
    { loginMethod: LoginMethod.supportsPrivateBrowser, loginUrl, elementIframeUrl: url },
  ];

  test.each(logins)('%j', (options) => {
    expect(() => checkLogin(options)).toThrow(ElementsError);
  });
});

test('other calls that do not compile are refused at run time', () => {
  // @ts-expect-error -- user_key_claim was removed.
  const claim: ApproveOptions = { ...invite, user_key_claim: 'sub' };
  // @ts-expect-error -- attributes was removed.
  const attributes: ApproveOptions = { ...invite, attributes: {} };
  // @ts-expect-error -- An element needs the envId.
  const noEnvironment: ElementOptions = { element: 'members' };

  expect(() => checkApprove(claim)).toThrow('A8');
  expect(() => checkApprove(attributes)).toThrow('A8');
  expect(() => checkElement(noEnvironment)).toThrow('envId');
});

test('the private browser login of the 0.x docs names its migration entry', () => {
  const options: LoginOptions = {
    loginUrl: 'https://example.com/login_private_browser',
    tenant: '<TENANT_KEY>',
    loginMethod: LoginMethod.supportsPrivateBrowser,
    // @ts-expect-error -- It was removed.
    elementIframeUrl:
      'https://embed.permit.io/<ELEMENT_NAME>?envId=<ENV_ID>&darkMode=false&tenantKey=<TENANT_KEY>&elementsToken=true',
  };

  expect(() => checkLogin(options)).toThrow(/elementIframeUrl.*A6 in MIGRATION\.md/u);
});
