import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { PermitElements } from '#src/elements';
import { type LoginInterface, LoginMethod } from '#src/types';

// What each call sends: the whole request at the fetch boundary, and the address of each frame.
const ENV_ID = '0123456789abcdef0123456789abcdef';
const LOGIN_URL = 'https://app.example.com/login';
const FRAME_URL = 'https://embed.example.com/v2/auth/login_elements?token=one-time';
const FE_LOGIN_URL = `https://api.permit.io/v2/auth/${ENV_ID}/elements_fe_login_as`;
const EMBED_AUTH_URL = `https://${ENV_ID}.embed.api.permit.io/v2/auth`;
const APPROVE_URL = `${EMBED_AUTH_URL}/${ENV_ID}/user_invites/inv%2F1/approve`;
const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

interface Sent {
  url: string;
  method: string;
  credentials: string;
  redirect: string;
  headers: Record<string, string>;
  body: string;
}
let requests: Sent[];
let frames: string[];

function answerWith(respond: () => Response) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const request = input as Request;
    const { url, method, credentials, redirect } = request;
    const headers = Object.fromEntries(request.headers);
    const body = await request.clone().text();
    requests.push({ url, method, credentials, redirect, headers, body });
    return respond();
  });
}

// 'include' asks the browser for cookies on an address of another origin too.
function posted(url: string, headers: Record<string, string>, body: string): Sent {
  const fixed = { method: 'POST', credentials: 'include', redirect: 'follow' };
  return { url, ...fixed, headers: { ...JSON_HEADERS, ...headers }, body };
}

const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

beforeEach(() => {
  requests = [];
  frames = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', {
    createElement: () => ({ style: {}, addEventListener: vi.fn(), contentWindow: null }),
    body: { append: (frame: { src: string }) => frames.push(frame.src) },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const bearer = { loginMethod: LoginMethod.bearer, loginUrl: LOGIN_URL, token: 'TOKEN' };
const header = {
  loginMethod: LoginMethod.header,
  loginUrl: LOGIN_URL,
  headers: { 'X-Auth': 'HEADER' },
};
const frontendOnly = {
  loginMethod: LoginMethod.frontendOnly,
  userJwt: 'JWT',
  tenant: 'acme',
  envId: ENV_ID,
};
const privateBrowser = {
  loginMethod: LoginMethod.supportsPrivateBrowser,
  loginUrl: LOGIN_URL,
  elementIframeUrl: 'https://embed.example.com/element',
  tenant: 'acme',
};
const FE_BODY = '{"tenant_id":"acme","user_jwt":"JWT"}';

test.each<{ name: string; options: LoginInterface; expected: Sent }>([
  {
    name: 'bearer',
    options: { ...bearer, tenant: 'acme' },
    expected: posted(LOGIN_URL, { authorization: 'Bearer TOKEN' }, '{"tenant":"acme"}'),
  },
  {
    name: 'bearer without a tenant',
    options: bearer,
    expected: posted(LOGIN_URL, { authorization: 'Bearer TOKEN' }, '{}'),
  },
  {
    name: 'bearer, with a login route on another origin,',
    options: { ...bearer, loginUrl: 'https://auth.example.net/login' },
    expected: posted('https://auth.example.net/login', { authorization: 'Bearer TOKEN' }, '{}'),
  },
  {
    name: 'bearer with headers it does not use',
    options: { ...bearer, headers: { 'X-Auth': 'HEADER' } },
    expected: posted(LOGIN_URL, { authorization: 'Bearer TOKEN' }, '{}'),
  },
  {
    name: 'header',
    options: { ...header, tenant: 'acme' },
    expected: posted(LOGIN_URL, { 'x-auth': 'HEADER' }, '{"tenant":"acme"}'),
  },
  {
    name: 'header with a token it does not use',
    options: { ...header, token: 'TOKEN' },
    expected: posted(LOGIN_URL, { 'x-auth': 'HEADER' }, '{}'),
  },
  {
    name: 'header with its own Accept and Content-Type',
    options: {
      ...header,
      headers: { ACCEPT: 'application/vnd.app+json', 'content-type': 'application/vnd.app+json' },
    },
    expected: posted(
      LOGIN_URL,
      { accept: 'application/vnd.app+json', 'content-type': 'application/vnd.app+json' },
      '{}',
    ),
  },
  {
    name: 'header with an undefined value',
    options: {
      ...header,
      headers: { 'X-Auth': 'HEADER', 'X-Unset': undefined } as unknown as Record<string, string>,
    },
    expected: posted(LOGIN_URL, { 'x-auth': 'HEADER' }, '{}'),
  },
  {
    name: 'header with one name in two spellings',
    options: { ...header, headers: { 'X-Auth': 'ONE', 'x-auth': 'TWO' } },
    expected: posted(LOGIN_URL, { 'x-auth': 'ONE, TWO' }, '{}'),
  },
  {
    name: 'header with an empty Accept',
    options: { ...header, headers: { Accept: '' } },
    expected: posted(LOGIN_URL, {}, '{}'),
  },
  {
    name: 'header with null for its headers',
    options: { ...header, headers: null as unknown as Record<string, string> },
    expected: posted(LOGIN_URL, {}, '{}'),
  },
  {
    name: 'header with a Headers object',
    options: {
      ...header,
      headers: new Headers({ 'X-Auth': 'HEADER' }) as unknown as Record<string, string>,
    },
    expected: posted(LOGIN_URL, { 'x-auth': 'HEADER' }, '{}'),
  },
  {
    name: 'frontendOnly',
    options: frontendOnly,
    expected: posted(FE_LOGIN_URL, {}, FE_BODY),
  },
  {
    name: 'frontendOnly with a user key claim',
    options: { ...frontendOnly, userKeyClaim: 'email' },
    expected: posted(
      FE_LOGIN_URL,
      {},
      '{"tenant_id":"acme","user_jwt":"JWT","user_key_claim":"email"}',
    ),
  },
  {
    name: 'supportsPrivateBrowser with a token',
    options: { ...privateBrowser, token: 'TOKEN' },
    expected: posted(LOGIN_URL, { authorization: 'Bearer TOKEN' }, '{"tenant":"acme"}'),
  },
  {
    name: 'supportsPrivateBrowser with headers and a token',
    options: { ...privateBrowser, headers: { 'X-Auth': 'HEADER' }, token: 'TOKEN' },
    expected: posted(LOGIN_URL, { 'x-auth': 'HEADER' }, '{"tenant":"acme"}'),
  },
  {
    name: 'supportsPrivateBrowser with neither',
    options: privateBrowser,
    expected: posted(LOGIN_URL, {}, '{"tenant":"acme"}'),
  },
])('a $name login posts one request', async ({ options, expected }) => {
  answerWith(() => Response.json({}, { status: 401 }));

  await expect(new PermitElements().login(options)).rejects.toThrow('Error while trying to login');

  expect(requests).toEqual([expected]);
  expect(frames).toEqual([]);
});

test.each([
  { name: 'bearer', options: bearer, answer: { url: FRAME_URL } },
  { name: 'header', options: header, answer: { url: FRAME_URL } },
  { name: 'frontendOnly', options: frontendOnly, answer: { redirect_url: FRAME_URL } },
])('an accepted $name login opens the answered address in a frame', async ({ options, answer }) => {
  answerWith(() => Response.json(answer));

  void new PermitElements().login(options);
  await flush();

  expect(requests).toHaveLength(1);
  expect(frames).toEqual([FRAME_URL]);
});

test('a cookie login opens its loginUrl in a frame and sends no request', async () => {
  answerWith(() => Response.json({}));

  void new PermitElements().login({
    loginMethod: LoginMethod.cookie,
    loginUrl: LOGIN_URL,
    tenant: 'acme',
  });
  await flush();

  expect(requests).toEqual([]);
  expect(frames).toEqual([`${LOGIN_URL}?tenant=acme`]);
});

// The types refuse these methods, but JavaScript callers can pass them.
test.each([null, 'Cookie'])(
  'a login with the unknown method %s opens its loginUrl in a frame, without the tenant',
  async (method) => {
    answerWith(() => Response.json({}));

    void new PermitElements().login({
      loginMethod: method as LoginMethod,
      loginUrl: LOGIN_URL,
      tenant: 'acme',
    });
    await flush();

    expect(requests).toEqual([]);
    expect(frames).toEqual([LOGIN_URL]);
  },
);

test('approve posts one request', async () => {
  answerWith(() => Response.json({ ok: true }));

  await new PermitElements().approve({
    inviteCode: 'inv/1',
    email: 'invitee@example.com',
    token: 'TOKEN',
    envId: ENV_ID,
  });

  const body = '{"email":"invitee@example.com","user_key_claim":"sub","attributes":{}}';
  expect(requests).toEqual([posted(APPROVE_URL, { authorization: 'Bearer TOKEN' }, body)]);
});

test('logout opens the logout address of its environment in a frame', async () => {
  answerWith(() => Response.json({}));
  const elements = new PermitElements();
  elements.me = { actor: { env_id: ENV_ID } };

  void elements.logout();
  await flush();

  expect(requests).toEqual([]);
  expect(frames).toEqual([`${EMBED_AUTH_URL}/logout`]);
});

test.each([408, 429, 500, 503])('a request answered %i is not sent again', async (status) => {
  answerWith(() => Response.json({}, { status, headers: { 'retry-after': '0' } }));
  const elements = new PermitElements();

  await expect(elements.login(bearer)).rejects.toThrow('Error while trying to login');
  await expect(
    elements.approve({ inviteCode: 'inv/1', email: 'a@example.com', token: 'T', envId: ENV_ID }),
  ).rejects.toMatchObject({ status });
  await vi.advanceTimersByTimeAsync(60_000);

  expect(requests.map(({ url }) => url)).toEqual([LOGIN_URL, APPROVE_URL]);
});
