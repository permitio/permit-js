import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { isPermitEmbedOrigin, PERMIT_URL, PermitElements } from '#src/elements';
import { sendTokenToIframe } from '#src/send-token';
import { LoginMethod } from '#src/types';

const ENV_ID = '0123456789abcdef0123456789abcdef';
const OTHER_ENV_ID = 'fedcba9876543210fedcba9876543210';
const APPROVE_PATH = `/v2/auth/${ENV_ID}/user_invites`;
const OTHER_APPROVE_PATH = `/v2/auth/${OTHER_ENV_ID}/user_invites`;
const DASHED_ENV_ID = '01234567-89ab-cdef-0123-456789abcdef';

// A minimal window/document: enough for login(), logout() and sendTokenToIframe()
// under the node environment.
let listeners: Set<(msg: any) => void>;
let appended: any[];

// As in a browser, an iframe has a contentWindow only while it is in the document.
function makeElement(): any {
  const element: any = {
    style: {},
    contentWindow: null,
    addEventListener(name: string, callback: () => void) {
      if (name === 'load') element.loaded = callback;
    },
  };
  element.remove = () => {
    const index = appended.indexOf(element);
    if (index !== -1) appended.splice(index, 1);
    element.contentWindow = null;
  };
  return element;
}

function attach(element: any) {
  appended.push(element);
  element.contentWindow = { postMessage: vi.fn() };
}

// The network. Each request gets an answer of its own, as a real fetch gives.
function answerRequests(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(body));
}

// For a test where approve() must refuse before it sends anything.
function refuseRequests() {
  return vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
}

function sentRequests(fetchMock: ReturnType<typeof answerRequests>): Request[] {
  return fetchMock.mock.calls.map(([request]) => request as Request);
}

const PAGE = 'https://app.example.com/';

// In a page, a Request resolves its address against the page's.
class PageRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, PAGE) : input, init);
  }
}

beforeEach(() => {
  listeners = new Set();
  appended = [];
  (globalThis as any).window = {
    addEventListener: (_type: string, listener: (msg: any) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (msg: any) => void) =>
      listeners.delete(listener),
  };
  (globalThis as any).document = {
    baseURI: PAGE,
    getElementById: () => null,
    querySelectorAll: () => appended,
    createElement: makeElement,
    body: { append: attach },
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (globalThis as any).window;
  delete (globalThis as any).document;
});

// A login without an answer says that a deployment other than Permit SaaS must pass permitApiUrl.
const NO_ANSWER = /did not answer within 10 seconds;.*permitApiUrl/u;
// A login page that loaded and gave no answer says what can be the reason.
const LOADED_WITHOUT_ANSWER =
  "The login page gave no answer: the login route did not redirect to Permit's login address, " +
  'the login link was used or has expired, or permitApiUrl does not name this deployment.';

const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

function post(msg: { origin: string; source: unknown; data: unknown }) {
  listeners.forEach((listener) => listener(msg));
}

function startLogin(elements: PermitElements, permitApiUrl?: string) {
  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
    ...(permitApiUrl === undefined ? {} : { permitApiUrl }),
  });
  const [iframe] = appended;
  expect(iframe).toBeDefined();
  return { login, iframe };
}

const SAAS_ORIGINS = [
  `https://${ENV_ID}.embed.api.permit.io`,
  `https://${ENV_ID}.embed.api.stg.permit.io`,
  'https://embed.api.permit.io',
  'https://embed.permit.io',
];

test.each(SAAS_ORIGINS)('the origin check accepts %s', (origin) => {
  expect(PERMIT_URL.test(origin)).toBe(true);
  expect(isPermitEmbedOrigin(origin)).toBe(true);
});

test('each dot of an accepted origin must be a dot', () => {
  for (const origin of SAAS_ORIGINS) {
    origin.split('').forEach((character, index) => {
      if (character !== '.') return;
      for (const other of ['x', '-']) {
        const changed = origin.slice(0, index) + other + origin.slice(index + 1);
        expect([changed, isPermitEmbedOrigin(changed)]).toEqual([changed, false]);
      }
    });
  }
});

test.each([
  'https://example.com',
  `https://${ENV_ID}.embed.api.permit.io.example.com`,
  `http://${ENV_ID}.embed.api.permit.io`,
  'not a url',
])('the origin check refuses %s', (origin) => {
  expect(isPermitEmbedOrigin(origin)).toBe(false);
});

test.each([
  [`https://${ENV_ID}.embed.api.example.com`, 'https://api.example.com', true],
  ['http://localhost:8000', 'http://localhost:8000', true],
  ['http://127.0.0.1:8000', 'http://127.0.0.1:8000', true],
  ['http://[::1]:8000', 'http://[::1]:8000', true],
  [`https://${ENV_ID}.embed.10.0.0.1.example.com`, 'https://10.0.0.1.example.com', true],
  ['https://10.0.0.1.example.com', 'https://10.0.0.1.example.com', false],
  [`http://${ENV_ID}.embed.localhost:8000`, 'http://localhost:8000', false],
  ['http://localhost:8001', 'http://localhost:8000', false],
  // oxlint-disable-next-line no-script-url -- The invalid protocol must be rejected.
  ['javascript://x', 'javascript:alert(1)', false],
  [`https://${ENV_ID}.embed.other.example.com`, 'https://api.example.com', false],
  ['https://embed.api.example.com', 'https://api.example.com', false],
  [`https://${ENV_ID}.embed.api.example.com:8443`, 'https://api.example.com', false],
  [`https://${ENV_ID.slice(1)}.embed.api.example.com`, 'https://api.example.com', false],
  [`http://${ENV_ID}.embed.api.example.com`, 'https://api.example.com', false],
])("a deployment's own embed origin %s, for API %s: %s", (origin, permitApiUrl, accepted) => {
  expect(isPermitEmbedOrigin(origin, permitApiUrl)).toBe(accepted);
});

test('the origin check accepts a trusted origin exactly as given', () => {
  expect(
    isPermitEmbedOrigin('https://embed.example.com', undefined, ['https://embed.example.com']),
  ).toBe(true);
  expect(
    isPermitEmbedOrigin('https://embed.example.com:8443', undefined, ['https://embed.example.com']),
  ).toBe(false);
});

test('login takes an error answer from a trusted origin', async () => {
  const elements = new PermitElements();
  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
    permitApiUrl: 'https://api.example.com',
    trustedOrigins: ['https://embed.example.com'],
  });
  const [iframe] = appended;

  post({
    origin: 'https://embed.example.com',
    source: iframe.contentWindow,
    data: { success: false, error: 'denied' },
  });

  await expect(login).rejects.toBe('denied');
});

test('login takes no success answer from a trusted origin', async () => {
  const elements = new PermitElements();
  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
    permitApiUrl: 'https://api.example.com',
    trustedOrigins: ['https://embed.example.com'],
  });
  const [iframe] = appended;
  const me = { actor: { env_id: ENV_ID } };

  post({
    origin: 'https://embed.example.com',
    source: iframe.contentWindow,
    data: { success: true, me },
  });
  expect(elements.isConnected).toBe(false);
  expect(elements.me).toBeUndefined();

  post({
    origin: `https://${ENV_ID}.embed.api.example.com`,
    source: iframe.contentWindow,
    data: { success: true, me },
  });
  await expect(login).resolves.toBe(true);
});

test('login compares trustedOrigins entries as origins', async () => {
  const elements = new PermitElements();
  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
    trustedOrigins: ['https://Embed.Example.com:443/error/'],
  });
  const [iframe] = appended;

  post({
    origin: 'https://embed.example.com',
    source: iframe.contentWindow,
    data: { success: false, error: 'denied' },
  });

  await expect(login).rejects.toBe('denied');
});

// oxlint-disable-next-line no-script-url -- The invalid protocol must be rejected.
test.each(['null', 'embed.example.com', 'javascript:alert(1)', 'file:///tmp/x'])(
  'login refuses the trustedOrigins entry %p',
  async (entry) => {
    const elements = new PermitElements();

    await expect(
      elements.login({
        loginUrl: 'https://app.example.com/login',
        loginMethod: LoginMethod.cookie,
        trustedOrigins: [entry],
      }),
    ).rejects.toThrow(`trustedOrigins entry ${entry}`);
    expect(appended).toHaveLength(0);
    expect(listeners.size).toBe(0);
  },
);

test('a connected login still refuses an invalid trustedOrigins entry', async () => {
  const elements = new PermitElements();
  elements.isConnected = true;

  await expect(
    elements.login({
      loginUrl: 'https://app.example.com/login',
      loginMethod: LoginMethod.cookie,
      trustedOrigins: ['null'],
    }),
  ).rejects.toThrow('trustedOrigins entry null');
});

test.each([
  ['api.example.com', false],
  ['api.example.com', true],
  ['//api.example.com', false],
  [String.raw`/\api.example.com`, false],
  ['ftp://api.example.com', false],
  // `//` (`/` once its trailing `/` is dropped) and `/\t` would request `//v2/auth/...`,
  // which leaves the page's origin.
  ['//', false],
  ['/\t', false],
  // Values that name a host, whatever base the check resolves them against.
  ['//a.invalid', false],
  [String.raw`/\b.invalid`, false],
  [null, false],
  // The path of a request can't follow a query or a fragment.
  ['https://api.example.com/?region=eu', false],
  ['https://api.example.com/#eu', false],
  ['/permit-api?region=eu', false],
  ['/permit-api?', false],
  ['/permit-api#eu', false],
])('login refuses the permitApiUrl %p (connected: %p)', async (permitApiUrl, connected) => {
  const elements = new PermitElements();
  elements.isConnected = connected;

  await expect(
    elements.login({
      loginUrl: 'https://app.example.com/login',
      loginMethod: LoginMethod.cookie,
      permitApiUrl: permitApiUrl as string,
    }),
  ).rejects.toThrow(
    "login: permitApiUrl must be an http(s) URL or a path on this page's origin, " +
      'without a query or fragment',
  );
  expect(appended).toHaveLength(0);
  expect(listeners.size).toBe(0);
});

test.each([
  ['https://app.example.com/login', 'acme', 'https://app.example.com/login?tenant=acme'],
  ['/login?a=1', 't&x=1', '/login?a=1&tenant=t%26x%3D1'],
  ['/login#top?x', 'acme corp', '/login?tenant=acme%20corp#top?x'],
  ['/login?a=1#top', 'acme', '/login?a=1&tenant=acme#top'],
  // Every other byte stays, so that a query that the app has signed still matches.
  [
    '/login?embed&to=a%20b~*&sig=x%2By+z',
    'acme',
    '/login?embed&to=a%20b~*&sig=x%2By+z&tenant=acme',
  ],
  ['/login?tenant=old', 'acme', '/login?tenant=old&tenant=acme'],
  ['/login?a=b%20c#top', undefined, '/login?a=b%20c#top'],
])('a cookie login at %s for the tenant %s opens %s', (loginUrl, tenant, opened) => {
  void new PermitElements().login({
    loginMethod: LoginMethod.cookie,
    loginUrl,
    ...(tenant === undefined ? {} : { tenant }),
  });

  expect(appended[0].src).toBe(opened);
});

test("login resolves on the login iframe's answer", async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const me = { actor: { env_id: ENV_ID } };

  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me },
  });

  await expect(login).resolves.toBe(true);
  expect(elements.isConnected).toBe(true);
  expect(elements.me).toEqual(me);
  expect(listeners.size).toBe(0);
});

test("login accepts the embed origin of a deployment's own API URL", async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://api.example.com');

  post({
    origin: `https://${ENV_ID}.embed.api.example.com`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });

  await expect(login).resolves.toBe(true);
});

test('login ignores answers from another origin or another window, then times out', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const answer = { success: true, me: { actor: { env_id: ENV_ID } } };

  post({ origin: 'https://example.com', source: iframe.contentWindow, data: answer });
  post({ origin: `https://${ENV_ID}.embed.api.permit.io`, source: {}, data: answer });
  expect(elements.isConnected).toBe(false);
  expect(elements.me).toBeUndefined();

  vi.advanceTimersByTime(10_000);
  await expect(login).rejects.toThrow(NO_ANSWER);
  expect(elements.isConnected).toBe(false);
  expect(listeners.size).toBe(0);
  expect(appended).toHaveLength(0);
});

test('login ignores an error answer from another origin', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);

  post({
    origin: 'https://example.com',
    source: iframe.contentWindow,
    data: { success: false, error: 'denied' },
  });
  expect(listeners.size).toBe(1);

  vi.advanceTimersByTime(10_000);
  await expect(login).rejects.toThrow(NO_ANSWER);
});

test.each([
  ['no%20such%20user', 'no such user'],
  ['50%off', '50%off'],
  [undefined, 'Permit Elements login failed'],
  [42, 'Permit Elements login failed'],
  [{ message: 'denied' }, 'Permit Elements login failed'],
])("login rejects with the login iframe's error (%p)", async (error, expected) => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);

  post({
    origin: 'https://embed.api.permit.io',
    source: iframe.contentWindow,
    data: { success: false, error },
  });

  await expect(login).rejects.toBe(expected);
  expect(listeners.size).toBe(0);
});

test('once its iframe is gone, login ignores a message without a source', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  iframe.remove();

  post({ origin: 'https://embed.api.permit.io', source: null, data: { success: true, me: {} } });
  vi.advanceTimersByTime(10_000);

  await expect(login).rejects.toThrow(NO_ANSWER);
  expect(elements.isConnected).toBe(false);
});

test('a failed login does not hold up the logout queued behind it', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const logout = elements.logout();

  post({
    origin: 'https://embed.api.permit.io',
    source: iframe.contentWindow,
    data: { success: false, error: 'no' },
  });

  await expect(login).rejects.toBe('no');
  // No session to end: the login failed.
  await expect(logout).resolves.toBe(false);
});

test('the timeout still settles login when the page already removed the iframe', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  iframe.remove();

  vi.advanceTimersByTime(10_000);

  await expect(login).rejects.toThrow(NO_ANSWER);
  expect(listeners.size).toBe(0);
});

// How `login` settled, if it did, once `ms` more have passed.
async function after(ms: number, login: Promise<boolean>): Promise<unknown> {
  let outcome: unknown = 'still waiting';
  void login.then(
    (value) => {
      outcome = value;
    },
    (error: Error) => {
      outcome = error.message;
    },
  );
  vi.advanceTimersByTime(ms);
  await flush();
  return outcome;
}

test('a login frame that never loads has 10 seconds to answer', async () => {
  const { login } = startLogin(new PermitElements());

  await expect(after(9999, login)).resolves.toBe('still waiting');
  expect(appended).toHaveLength(1);
  await expect(after(1, login)).resolves.toMatch(NO_ANSWER);
  expect(appended).toHaveLength(0);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('a login frame that loaded has 3 more seconds to answer', async () => {
  const { login, iframe } = startLogin(new PermitElements());

  await expect(after(1000, login)).resolves.toBe('still waiting');
  iframe.loaded();
  await expect(after(2999, login)).resolves.toBe('still waiting');
  expect(appended).toHaveLength(1);
  await expect(after(1, login)).resolves.toBe(LOADED_WITHOUT_ANSWER);
  expect(appended).toHaveLength(0);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('each load of the login frame starts its 3 seconds again, within the 10', async () => {
  const { login, iframe } = startLogin(new PermitElements());

  iframe.loaded();
  await expect(after(2500, login)).resolves.toBe('still waiting');
  iframe.loaded();
  await expect(after(2500, login)).resolves.toBe('still waiting');
  iframe.loaded();
  await expect(after(2500, login)).resolves.toBe('still waiting');
  iframe.loaded();
  await expect(after(2499, login)).resolves.toBe('still waiting');
  await expect(after(1, login)).resolves.toMatch(NO_ANSWER);
});

test('a slow login page that answers after 9 seconds logs in', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);

  await expect(after(9000, login)).resolves.toBe('still waiting');
  iframe.loaded();
  await expect(after(900, login)).resolves.toBe('still waiting');
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });

  await expect(login).resolves.toBe(true);
  expect(elements.isConnected).toBe(true);
});

test.each([
  { success: true, me: {} },
  { success: false, error: 'denied' },
])('the answer %j ends the wait and removes the login frame', async (data) => {
  const { login, iframe } = startLogin(new PermitElements());
  iframe.loaded();

  post({ origin: 'https://embed.api.permit.io', source: iframe.contentWindow, data });

  await login.catch(() => {});
  expect(appended).toHaveLength(0);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('a login that cannot add its iframe stops listening', async () => {
  (globalThis as any).document.body.append = () => {
    throw new TypeError('no body');
  };
  const elements = new PermitElements();

  await expect(
    elements.login({ loginUrl: 'https://app.example.com/login', loginMethod: LoginMethod.cookie }),
  ).rejects.toThrow('no body');
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('a second login waits for the first, then finds it connected', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const second = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
  });

  expect(appended).toHaveLength(1);
  post({
    origin: 'https://embed.api.permit.io',
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });
  await expect(login).resolves.toBe(true);
  await expect(second).resolves.toBe(true);
  expect(appended).toHaveLength(0);
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('already connected'));
});

test('login, logout and login again run in that order', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const logout = elements.logout();
  const again = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
  });

  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
  await flush();

  const secondLoginIframe = appended.at(-1);
  expect(secondLoginIframe).not.toBe(iframe);
  post({
    origin: 'https://embed.api.permit.io',
    source: secondLoginIframe.contentWindow,
    data: { success: true, me: {} },
  });
  await expect(again).resolves.toBe(true);
  expect(elements.isConnected).toBe(true);
});

test('login still waits for logout after the previous login settles', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const logout = elements.logout();
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);

  const before = [...appended];
  const again = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
  });
  await flush();
  expect(appended).toEqual(before);

  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
  await flush();
  const againIframe = appended.at(-1);
  expect(before).not.toContain(againIframe);
  post({
    origin: 'https://embed.api.permit.io',
    source: againIframe.contentWindow,
    data: { success: true, me: {} },
  });
  await expect(again).resolves.toBe(true);
});

test('a login whose request stalls gives up, and the logout behind it runs', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
  const elements = new PermitElements();
  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.bearer,
    token: 't',
  });
  const logout = elements.logout('https://app.example.com/logout');
  await flush();
  expect(appended).toHaveLength(0);

  vi.advanceTimersByTime(10_000);
  await expect(login).rejects.toThrow('login request took longer than 10 seconds');
  await flush();
  expect(appended.map((iframe) => iframe.src)).toEqual(['https://app.example.com/logout']);
  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
});

test('a bearer login uses its own token during concurrent approval', async () => {
  const fetchMock = answerRequests({ url: 'https://app.example.com/frame' });
  const elements = new PermitElements();

  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.bearer,
    token: 'login-token',
  });
  const approve = elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 'approve-token',
    envId: ENV_ID,
  });
  await approve;
  await flush();

  const sent = sentRequests(fetchMock).find(({ url }) => url === 'https://app.example.com/login');
  expect(sent?.headers.get('authorization')).toBe('Bearer login-token');
  vi.advanceTimersByTime(10_000);
  await expect(login).rejects.toThrow(NO_ANSWER);
});

test('private-browser login resolves before sending the token and stays disconnected', async () => {
  answerRequests({ url: 'token-1' });
  const element = makeElement();
  attach(element);
  element.src = 'https://elements.example.com/';
  const elements = new PermitElements();

  await expect(
    elements.login({
      loginUrl: 'https://app.example.com/login',
      loginMethod: LoginMethod.supportsPrivateBrowser,
      elementIframeUrl: 'https://elements.example.com/',
    }),
  ).resolves.toBe(true);
  expect(elements.isConnected).toBe(false);
  expect(element.contentWindow.postMessage).not.toHaveBeenCalled();

  vi.advanceTimersByTime(400);
  expect(element.contentWindow.postMessage).toHaveBeenCalledWith(
    { type: 'permitToken', permitToken: 'token-1' },
    'https://elements.example.com',
  );
});

test('an immediate login failure leaves no timer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new TypeError('invalid header value');
  });
  const elements = new PermitElements();

  await expect(
    elements.login({
      loginUrl: 'https://app.example.com/login',
      loginMethod: LoginMethod.bearer,
      token: 't',
    }),
  ).rejects.toThrow('Error while trying to login');
  expect(vi.getTimerCount()).toBe(0);
});

test('a synchronous login or logout failure does not hold up later calls', async () => {
  const elements = new PermitElements();
  (elements as any).startLogin = () => {
    throw new TypeError('bad arguments');
  };

  await expect(elements.login({ loginMethod: LoginMethod.cookie })).rejects.toThrow(
    'bad arguments',
  );
  await expect(elements.logout()).resolves.toBe(false);
});

test('a second logout waits for the first', async () => {
  const elements = new PermitElements();
  elements.me = { actor: { env_id: ENV_ID } };
  const first = elements.logout();
  let secondDone = false;
  const second = elements.logout().then((result) => {
    secondDone = true;
    return result;
  });
  await flush();
  expect(secondDone).toBe(false);

  appended[0].loaded();
  await expect(first).resolves.toBe(true);
  // The first ended the session.
  await expect(second).resolves.toBe(false);
});

test('a logout whose frame never loads waits 10 seconds, then removes the frame', async () => {
  const elements = new PermitElements();
  elements.me = { actor: { env_id: ENV_ID } };
  const logout = elements.logout();

  vi.advanceTimersByTime(9999);
  await flush();
  expect(appended).toHaveLength(1);

  vi.advanceTimersByTime(1);
  await expect(logout).resolves.toBe(true);
  expect(appended).toHaveLength(0);
});

test("logout loads the environment's logout URL and resolves once it has loaded", async () => {
  const elements = new PermitElements();
  elements.isConnected = true;
  elements.me = { actor: { env_id: DASHED_ENV_ID.toUpperCase() } };

  const logout = elements.logout();
  await Promise.resolve();
  const [iframe] = appended;
  expect(iframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  iframe.loaded();

  await expect(logout).resolves.toBe(true);
  expect(appended).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(elements.isConnected).toBe(false);
  expect(elements.me).toBeUndefined();
});

test('logout ends the session on the origin that answered the login', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://proxy.example.com');
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  const logout = elements.logout();
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
});

test('logout on a deployment reached on localhost uses its API origin', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'http://localhost:8000');
  post({
    origin: 'http://localhost:8000',
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);

  const logout = elements.logout();
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe('http://localhost:8000/v2/auth/logout');
  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
});

test('logout uses the API URL of the login', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://api.example.com');
  post({
    origin: `https://${ENV_ID}.embed.api.example.com`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  const logout = elements.logout();
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.example.com/v2/auth/logout`);
  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
});

test.each([undefined, { actor: {} }, { actor: { env_id: 'example.com/x' } }])(
  'logout without a known session loads nothing and resolves false (%p)',
  async (me) => {
    const elements = new PermitElements();
    elements.isConnected = true;
    elements.me = me;

    await expect(elements.logout()).resolves.toBe(false);
    expect(appended).toHaveLength(0);
    expect(elements.isConnected).toBe(false);
    expect(elements.me).toBeUndefined();
  },
);

test('logout ends a session whose login answer had no environment id', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });
  await expect(login).resolves.toBe(true);

  const logout = elements.logout();
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  logoutIframe.loaded();
  await expect(logout).resolves.toBe(true);
});

test("a logout after a login's logout has nothing to end", async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });
  await expect(login).resolves.toBe(true);
  const first = elements.logout();
  await flush();
  appended.at(-1).loaded();
  await expect(first).resolves.toBe(true);

  const count = appended.length;
  const second = elements.logout();
  await flush();
  expect(appended).toHaveLength(count);
  await expect(second).resolves.toBe(false);
});

test('a logout that cannot add its iframe rejects, and can be tried again', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);
  const { body } = (globalThis as any).document;
  body.append = () => {
    throw new TypeError('no body');
  };

  await expect(elements.logout()).rejects.toThrow('no body');
  expect(vi.getTimerCount()).toBe(0);
  expect(elements.isConnected).toBe(false);

  body.append = attach;
  const logout = elements.logout();
  expect(appended.map(({ src }) => src)).toEqual([
    `https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`,
  ]);
  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
  expect(elements.me).toBeUndefined();
  await expect(elements.logout()).resolves.toBe(false);
});

test('logout loads the logout URL it is given', async () => {
  const elements = new PermitElements();
  elements.isConnected = true;
  elements.me = { actor: { env_id: ENV_ID } };

  let done = false;
  const logout = elements.logout('https://app.example.com/logout').then((result) => {
    done = true;
    return result;
  });
  expect(appended.map((iframe) => iframe.src)).toEqual(['https://app.example.com/logout']);
  await flush();
  expect(done).toBe(false);

  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
  expect(elements.me).toBeUndefined();
  expect(elements.isConnected).toBe(false);
});

test('logout waits for a login in flight, then ends it', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  const logout = elements.logout();

  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);
  await flush();
  const logoutIframe = appended.at(-1);
  expect(logoutIframe.src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  logoutIframe.loaded();

  await expect(logout).resolves.toBe(true);
  expect(elements.isConnected).toBe(false);
});

test('login waits for a logout still loading', async () => {
  const elements = new PermitElements();
  elements.me = { actor: { env_id: ENV_ID } };
  const logout = elements.logout();
  const [logoutIframe] = appended;

  const login = elements.login({
    loginUrl: 'https://app.example.com/login',
    loginMethod: LoginMethod.cookie,
  });
  await flush();
  expect(appended).toEqual([logoutIframe]);

  logoutIframe.loaded();
  await logout;
  await flush();
  expect(appended).toHaveLength(1);
  expect(appended[0]).not.toBe(logoutIframe);
  vi.advanceTimersByTime(10_000);
  await expect(login).rejects.toThrow(NO_ANSWER);
});

test('logout with an invalid API URL loads nothing', async () => {
  const elements = new PermitElements();
  elements.permitApiUrl = 'api.example.com';
  elements.me = { actor: { env_id: ENV_ID } };

  await expect(elements.logout()).resolves.toBe(false);
  expect(appended).toHaveLength(0);
});

test('approve refuses a permitApiUrl that is not a URL', async () => {
  const fetchMock = refuseRequests();
  const elements = new PermitElements();

  await expect(
    elements.approve({
      inviteCode: 'code',
      email: 'a@example.com',
      token: 't',
      envId: ENV_ID,
      permitApiUrl: 'not a url',
    }),
  ).rejects.toThrow('permitApiUrl must be an http(s) URL');
  expect(fetchMock).not.toHaveBeenCalled();
});

test("approve posts to the embed origin of the login's deployment", async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  elements.permitApiUrl = 'https://api.example.com';

  await expect(
    elements.approve({
      inviteCode: 'code-1',
      email: 'a@example.com',
      token: 't',
      envId: DASHED_ENV_ID,
    }),
  ).resolves.toEqual({ ok: true });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${ENV_ID}.embed.api.example.com${APPROVE_PATH}/code-1/approve`,
  );
});

test('approve puts the invite code in its URL as one path segment', async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();

  await elements.approve({
    inviteCode: '../../x?y#z',
    email: 'a@example.com',
    token: 't',
    envId: ENV_ID,
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${ENV_ID}.embed.api.permit.io${APPROVE_PATH}/..%2F..%2Fx%3Fy%23z/approve`,
  );
});

test.each(['', '.', '..', undefined as unknown as string, 1 as unknown as string])(
  'approve refuses the invite code %p',
  async (inviteCode) => {
    const fetchMock = refuseRequests();
    const elements = new PermitElements();

    await expect(
      elements.approve({ inviteCode, email: 'a@example.com', token: 't', envId: ENV_ID }),
    ).rejects.toThrow('inviteCode must be an invite code');
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

test("approve without a login answer posts to the environment's embed origin", async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  elements.me = { actor: { env_id: ENV_ID } };

  await elements.approve({ inviteCode: 'code', email: 'a@example.com', token: 't', envId: ENV_ID });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${ENV_ID}.embed.api.permit.io${APPROVE_PATH}/code/approve`,
  );
});

test('approve after a login posts to the origin that answered it', async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://proxy.example.com');
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({ inviteCode: 'code', email: 'a@example.com', token: 't', envId: ENV_ID });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${ENV_ID}.embed.api.permit.io${APPROVE_PATH}/code/approve`,
  );
});

test('approval stays on the staging deployment selected at login', async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://api.stg.permit.io');
  post({
    origin: `https://${ENV_ID}.embed.api.stg.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: OTHER_ENV_ID,
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${OTHER_ENV_ID}.embed.api.stg.permit.io${OTHER_APPROVE_PATH}/code/approve`,
  );
});

test.each([
  ['/', `${PAGE}v2/auth/${ENV_ID}/elements_fe_login_as`],
  ['/permit-api/', `${PAGE}permit-api/v2/auth/${ENV_ID}/elements_fe_login_as`],
])(
  'a frontendOnly login drops one trailing / from the page path %p',
  async (permitApiUrl, requested) => {
    vi.stubGlobal('Request', PageRequest);
    const fetchMock = answerRequests({ redirect_url: 'https://app.example.com/frame' });
    const elements = new PermitElements();
    void elements.login({
      loginMethod: LoginMethod.frontendOnly,
      tenant: 't',
      userJwt: 'jwt',
      envId: ENV_ID,
      permitApiUrl,
    });
    await flush();
    expect(sentRequests(fetchMock)[0]?.url).toBe(requested);
  },
);

test.each([
  ['https://api.example.com', 'https://api.example.com'],
  ['https://api.example.com/', 'https://api.example.com'],
  ['https://gateway.example.com/permit', 'https://gateway.example.com/permit'],
  ['https://gateway.example.com/permit/', 'https://gateway.example.com/permit'],
])('a frontendOnly login with the permitApiUrl %s posts below %s', async (permitApiUrl, base) => {
  const fetchMock = answerRequests({ redirect_url: 'https://app.example.com/frame' });
  void new PermitElements().login({
    loginMethod: LoginMethod.frontendOnly,
    tenant: 't',
    userJwt: 'jwt',
    envId: ENV_ID,
    permitApiUrl,
  });
  await flush();
  expect(sentRequests(fetchMock).map(({ url }) => url)).toEqual([
    `${base}/v2/auth/${ENV_ID}/elements_fe_login_as`,
  ]);
});

test('a login with a path in its permitApiUrl takes the answer of that host', async () => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://gateway.example.com/permit/');

  post({
    origin: `https://${ENV_ID}.embed.gateway.example.com`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });

  await expect(login).resolves.toBe(true);
});

test("a frontendOnly login takes a permitApiUrl that is a path on the page's origin", async () => {
  vi.stubGlobal('Request', PageRequest);
  const fetchMock = answerRequests({ redirect_url: 'https://app.example.com/frame' });
  const elements = new PermitElements();
  const login = elements.login({
    loginMethod: LoginMethod.frontendOnly,
    tenant: 't',
    userJwt: 'jwt',
    envId: ENV_ID,
    permitApiUrl: '/permit-api',
  });
  await flush();
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `${PAGE}permit-api/v2/auth/${ENV_ID}/elements_fe_login_as`,
  );
  const [iframe] = appended;
  expect(iframe.src).toBe('https://app.example.com/frame');

  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await expect(login).resolves.toBe(true);
  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: OTHER_ENV_ID,
  });
  expect(sentRequests(fetchMock)[1]?.url).toBe(
    `https://${OTHER_ENV_ID}.embed.api.permit.io${OTHER_APPROVE_PATH}/code/approve`,
  );
});

test.each([
  `https://${ENV_ID}.embed.api.stg.permit.io`,
  'https://embed.api.stg.permit.io',
  'https://embed.stg.permit.io',
  `https://${ENV_ID}.embed.stg.permit.io`,
])('after login at %s, another environment’s approval stays on staging', async (origin) => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://proxy.example.com');
  post({
    origin,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: OTHER_ENV_ID,
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${OTHER_ENV_ID}.embed.api.stg.permit.io${OTHER_APPROVE_PATH}/code/approve`,
  );
});

test("another environment's approval uses the login deployment", async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://api.example.com');
  post({
    origin: `https://${ENV_ID}.embed.api.example.com`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: OTHER_ENV_ID,
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${OTHER_ENV_ID}.embed.api.example.com${OTHER_APPROVE_PATH}/code/approve`,
  );
});

test('after SaaS login, another environment’s approval uses SaaS', async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements, 'https://proxy.example.com');
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: OTHER_ENV_ID,
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${OTHER_ENV_ID}.embed.api.permit.io${OTHER_APPROVE_PATH}/code/approve`,
  );
});

test("an explicit permitApiUrl overrides the session's deployment", async () => {
  const fetchMock = answerRequests({ ok: true });
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: { actor: { env_id: ENV_ID } } },
  });
  await login;

  await elements.approve({
    inviteCode: 'code',
    email: 'a@example.com',
    token: 't',
    envId: ENV_ID,
    permitApiUrl: 'https://api.example.com',
  });
  expect(sentRequests(fetchMock)[0]?.url).toBe(
    `https://${ENV_ID}.embed.api.example.com${APPROVE_PATH}/code/approve`,
  );
});

test('a login without an environment id still requires valid approval envId', async () => {
  const fetchMock = refuseRequests();
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true, me: {} },
  });
  await login;

  await expect(
    elements.approve({
      inviteCode: 'code',
      email: 'a@example.com',
      token: 't',
      envId: 'example.com/x?',
    }),
  ).rejects.toThrow('envId must be a Permit environment id');
  expect(fetchMock).not.toHaveBeenCalled();
});

const NOT_ENV_IDS = [
  `${ENV_ID}.example.com`,
  `x${ENV_ID}`,
  `${ENV_ID}0`,
  `${ENV_ID}/x`,
  ENV_ID.slice(1),
];

test.each(NOT_ENV_IDS)('approve refuses the envId %p', async (envId) => {
  const fetchMock = refuseRequests();
  const elements = new PermitElements();

  await expect(
    elements.approve({ inviteCode: 'code', email: 'a@example.com', token: 't', envId }),
  ).rejects.toThrow('envId must be a Permit environment id');
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each(NOT_ENV_IDS)('logout loads nothing for the environment id %p', async (envId) => {
  const elements = new PermitElements();
  elements.me = { actor: { env_id: envId } };

  await expect(elements.logout()).resolves.toBe(false);
  expect(appended).toHaveLength(0);
});

test('approve refuses a permitApiUrl that is not http or https', async () => {
  const fetchMock = refuseRequests();
  const elements = new PermitElements();

  await expect(
    elements.approve({
      inviteCode: 'code',
      email: 'a@example.com',
      token: 't',
      envId: ENV_ID,
      permitApiUrl: 'ftp://api.example.com',
    }),
  ).rejects.toThrow('permitApiUrl must be an http(s) URL');
  expect(fetchMock).not.toHaveBeenCalled();
});

test('approve refuses an envId that is not an environment id', async () => {
  const fetchMock = refuseRequests();
  const elements = new PermitElements();

  await expect(
    elements.approve({
      inviteCode: 'code',
      email: 'a@example.com',
      token: 't',
      envId: 'example.com/x?',
    }),
  ).rejects.toThrow('envId must be a Permit environment id');
  expect(fetchMock).not.toHaveBeenCalled();
});

test("sendTokenToIframe stops only on the element iframe's confirmation", () => {
  const iframe = makeElement();
  attach(iframe);
  iframe.src = 'https://elements.example.com/';
  const elementIframeUrl = 'https://elements.example.com/';

  sendTokenToIframe('token', elementIframeUrl);
  vi.advanceTimersByTime(400);
  expect(iframe.contentWindow.postMessage).toHaveBeenCalledTimes(1);

  post({ origin: 'https://example.com', source: {}, data: { type: 'permitTokenReceived' } });
  vi.advanceTimersByTime(400);
  expect(iframe.contentWindow.postMessage).toHaveBeenCalledTimes(2);

  post({
    origin: 'https://elements.example.com',
    source: iframe.contentWindow,
    data: { type: 'permitTokenReceived' },
  });
  vi.advanceTimersByTime(4000);
  expect(iframe.contentWindow.postMessage).toHaveBeenCalledTimes(2);
});

test('sendTokenToIframe stops listening once it gives up', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const iframe = makeElement();
  attach(iframe);
  iframe.src = 'https://elements.example.com/';

  sendTokenToIframe('token', 'https://elements.example.com/');
  vi.advanceTimersByTime(400 * 21);

  expect(listeners.size).toBe(0);
});

// oxlint-disable-next-line no-script-url -- The SDK has to refuse it.
const NOT_HTTP = ['javascript:void 0', ' java\nscript:void 0', 'data:text/html,', 'https://'];

test.each(NOT_HTTP)('login refuses the loginUrl %j before a request', async (loginUrl) => {
  const fetchMock = refuseRequests();
  for (const loginMethod of [
    LoginMethod.cookie,
    LoginMethod.bearer,
    LoginMethod.header,
    LoginMethod.supportsPrivateBrowser,
  ]) {
    const options = { token: 't', headers: {}, tenant: 'acme', elementIframeUrl: '/element' };
    await expect(new PermitElements().login({ ...options, loginMethod, loginUrl })).rejects.toThrow(
      'login: loginUrl must be an http(s) URL',
    );
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expect(appended).toEqual([]);
});

test.each(NOT_HTTP)('login refuses the answered address %j', async (address) => {
  answerRequests({ url: address, redirect_url: address });
  const elements = new PermitElements();
  await expect(
    elements.login({ loginMethod: LoginMethod.bearer, loginUrl: `${PAGE}login`, token: 't' }),
  ).rejects.toThrow("login: the address in the login route's answer must be an http(s) URL");
  await expect(
    elements.login({
      loginMethod: LoginMethod.frontendOnly,
      userJwt: 'jwt',
      tenant: 'acme',
      envId: ENV_ID,
    }),
  ).rejects.toThrow("login: the address in Permit's answer must be an http(s) URL");
  expect(appended).toEqual([]);
  expect(elements.isConnected).toBe(false);
});

test('a frontendOnly login ignores its loginUrl, whatever it is', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  answerRequests({ redirect_url: `https://${ENV_ID}.embed.api.permit.io/login` });
  const login = new PermitElements().login({
    loginMethod: LoginMethod.frontendOnly,
    loginUrl: 'data:text/html,',
    userJwt: 'jwt',
    tenant: 'acme',
    envId: ENV_ID,
  });
  await flush();
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: appended[0].contentWindow,
    data: { success: true },
  });
  await expect(login).resolves.toBe(true);
});

// A click handler gets an event, for one.
const NOT_ADDRESSES: any[] = [{ type: 'click' }, { success: true }, true, 1, () => ''];

test.each([...NOT_HTTP, ...NOT_ADDRESSES])(
  'logout refuses %o and keeps the session',
  async (url) => {
    const elements = new PermitElements();
    const { login, iframe } = startLogin(elements);
    post({
      origin: `https://${ENV_ID}.embed.api.permit.io`,
      source: iframe.contentWindow,
      data: { success: true },
    });
    await login;

    await expect(elements.logout(url)).rejects.toThrow('logout: logoutUrl must be an http(s) URL');
    expect(appended).toEqual([]);
    const logout = elements.logout();
    expect(appended[0].src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
    appended[0].loaded();
    await expect(logout).resolves.toBe(true);
  },
);

test('logout takes a URL object', async () => {
  const url: any = new URL('https://app.example.com/logout?a=~*');
  const logout = new PermitElements().logout(url);
  expect(String(appended[0].src)).toBe('https://app.example.com/logout?a=~*');
  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
});

test.each([undefined, null, ''])('logout(%o) ends the session of the login', async (url: any) => {
  const elements = new PermitElements();
  const { login, iframe } = startLogin(elements);
  post({
    origin: `https://${ENV_ID}.embed.api.permit.io`,
    source: iframe.contentWindow,
    data: { success: true },
  });
  await login;
  const logout = elements.logout(url);
  expect(appended[0].src).toBe(`https://${ENV_ID}.embed.api.permit.io/v2/auth/logout`);
  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
});

test('addresses can be paths on the page’s origin, and stay as they were given', async () => {
  const elements = new PermitElements();
  const login = elements.login({ loginMethod: LoginMethod.cookie, loginUrl: '/login?a=~*' });
  expect(appended[0].src).toBe('/login?a=~*');
  post({
    origin: 'https://embed.permit.io',
    source: appended[0].contentWindow,
    data: { success: true },
  });
  await expect(login).resolves.toBe(true);
  const logout = elements.logout('/logout');
  expect(appended[0].src).toBe('/logout');
  appended[0].loaded();
  await expect(logout).resolves.toBe(true);
});

test('cookie login with an empty tenant keeps the existing URL', async () => {
  const loginUrl = 'https://app.example.com/login?mode=embed';
  const login = new PermitElements().login({
    loginMethod: LoginMethod.cookie,
    loginUrl,
    tenant: '',
  });
  const [iframe] = appended;
  expect(iframe.src).toBe(loginUrl);
  post({
    origin: 'https://embed.permit.io',
    source: iframe.contentWindow,
    data: { success: true },
  });
  await expect(login).resolves.toBe(true);
});

test('a missing private-browser iframe stops retrying without logging its URL or token', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  sendTokenToIframe('example-token', 'https://elements.example.com/?private=1');
  vi.advanceTimersByTime(30_000);
  expect(error).toHaveBeenCalledWith('Permit Elements iframe not found');
  expect(vi.getTimerCount()).toBe(0);
});

test('private-browser login rejects opaque iframe origins', () => {
  expect(() => sendTokenToIframe('example-token', 'data:text/plain,test')).toThrow('http(s) URL');
  expect(vi.getTimerCount()).toBe(0);
});

test('a matching window at the wrong origin cannot confirm token receipt', () => {
  const frame = makeElement();
  frame.src = 'https://elements.example.com/path';
  attach(frame);
  sendTokenToIframe('example-token', frame.src);
  vi.advanceTimersByTime(400);
  post({
    origin: 'https://other.example.com',
    source: frame.contentWindow,
    data: { type: 'permitTokenReceived' },
  });
  vi.advanceTimersByTime(400);
  expect(frame.contentWindow.postMessage).toHaveBeenCalledTimes(2);
  expect(frame.contentWindow.postMessage).toHaveBeenCalledWith(
    { type: 'permitToken', permitToken: 'example-token' },
    'https://elements.example.com',
  );
});
