import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ApproveError, PermitElements } from '#src/elements';
import { type LoginInterface, LoginMethod } from '#src/types';

const envId = '0123456789abcdef0123456789abcdef';
const loginUrl = 'https://app.example.com/login';
const token = 'example-test-token';
const userJwt = 'example-test-jwt';
const browser: LoginInterface = {
  loginMethod: LoginMethod.supportsPrivateBrowser,
  loginUrl,
  elementIframeUrl: 'https://elements.example.com/',
};
const frontend: LoginInterface = {
  loginMethod: LoginMethod.frontendOnly,
  userJwt,
  tenant: 'example',
  envId,
};
const bearer: LoginInterface = { loginMethod: LoginMethod.bearer, token, loginUrl };
const header: LoginInterface = {
  loginMethod: LoginMethod.header,
  headers: { 'X-Auth-Token': token },
  loginUrl,
};
const invite = { inviteCode: 'invite', email: 'example@example.com', envId, token };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('document', { baseURI: 'https://app.example.com/' });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each([frontend, browser])(
  '$loginMethod never reuses credentials across login or invite attempts',
  async (next) => {
    const elements = new PermitElements();
    const requests: Request[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) => {
      requests.push(request as Request);
      return Response.json({}, { status: 403 });
    });
    for (const prior of ['approved', 'denied', 'bearer', 'header']) {
      if (prior === 'approved') {
        fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
        await expect(elements.approve(invite)).resolves.toEqual({ ok: true });
      } else if (prior === 'denied') {
        await expect(elements.approve(invite)).rejects.toBeInstanceOf(ApproveError);
      } else {
        await expect(elements.login(prior === 'bearer' ? bearer : header)).rejects.toThrow();
      }
      await expect(elements.login(next)).rejects.toThrow('Error while trying to login');
      const [request] = requests.slice(-1);
      expect(request?.headers.has('authorization')).toBe(false);
      expect(request?.headers.has('x-auth-token')).toBe(false);
    }
  },
);

test.each([bearer, header, { ...browser, token }])(
  '$loginMethod sends only its own credentials',
  async (options) => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({}, { status: 401 }));
    await expect(new PermitElements().login(options)).rejects.toThrow(
      'Error while trying to login',
    );
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.credentials).toBe('include');
    const custom = options.loginMethod === LoginMethod.header;
    expect(request.headers.get('authorization')).toBe(custom ? null : `Bearer ${token}`);
    expect(request.headers.get('x-auth-token')).toBe(custom ? token : null);
  },
);

test.each([frontend, bearer, header, { ...browser, token }])(
  '$loginMethod never logs a request or its credentials on failure',
  async (options) => {
    const elements = new PermitElements();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(
        () =>
          new Promise<Response>(() => {
            // Leave this request pending until the login timeout.
          }),
      );
    await expect(elements.login(options)).rejects.toThrow('Error while trying to login');
    await expect(elements.login(options)).rejects.toThrow('Error while trying to login');
    const pending = expect(elements.login(options)).rejects.toThrow('login request took longer');
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(console.error).not.toHaveBeenCalled();
  },
);

// An answer whose headers arrive and whose body never ends.
const stalled = (status: number) => new Response(new ReadableStream(), { status });

test('a refused login rejects at once, even if the body of the answer never ends', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(stalled(500));
  await expect(new PermitElements().login(bearer)).rejects.toThrow('Error while trying to login');
  expect(vi.getTimerCount()).toBe(0);
});

test('an accepted login whose answer never ends rejects after 10 seconds', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(stalled(200));
  const login = expect(new PermitElements().login(bearer)).rejects.toThrow(
    'login request took longer than 10 seconds',
  );
  await vi.advanceTimersByTimeAsync(10_000);
  await login;
  const [request, init] = fetchMock.mock.calls[0] ?? [];
  expect((request as Request).signal.aborted).toBe(true);
  expect(init?.signal?.aborted).toBe(true);
});

test.each([
  '',
  'other/path',
  'key%2fpath',
  'bad.key',
  'key with spaces',
  `${envId}?foo`,
  `${envId}#bar`,
  '../',
  'production',
  'My_deployment-2',
  undefined,
])('the frontendOnly envId %s is refused before a JWT is sent', async (invalid) => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
  const options = { ...frontend, envId: invalid } as LoginInterface;
  await expect(new PermitElements().login(options)).rejects.toThrow(
    "login: envId must be the environment's id, not its key. The id is the envId value in the " +
      "iframe address that the dashboard's Generate Code dialog shows.",
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  '01234567-89AB-CDEF-0123-456789ABCDEF',
  '01234567-89ab-cdef-0123-456789abcdef',
  envId.toUpperCase(),
])('frontendOnly sends the environment id %s as 32 lower-case hex digits', async (value) => {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({}, { status: 401 }));
  const options = { ...frontend, envId: value };
  await expect(new PermitElements().login(options)).rejects.toThrow('Error while trying to login');
  const request = fetchMock.mock.calls[0]?.[0] as Request;
  expect(request.url).toBe(`https://api.permit.io/v2/auth/${envId}/elements_fe_login_as`);
});
test.each([
  { options: { loginMethod: LoginMethod.cookie }, missing: 'loginUrl' },
  { options: { loginMethod: LoginMethod.bearer, loginUrl }, missing: 'token' },
  { options: { loginMethod: LoginMethod.header, loginUrl }, missing: 'headers' },
  {
    options: { loginMethod: LoginMethod.supportsPrivateBrowser, loginUrl },
    missing: 'elementIframeUrl',
  },
  { options: { loginMethod: LoginMethod.frontendOnly, envId }, missing: 'userJwt' },
  { options: { loginMethod: LoginMethod.frontendOnly, userJwt, envId }, missing: 'tenant' },
])('missing $missing prevents login before sending a request', async ({ options, missing }) => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
  await expect(new PermitElements().login(options)).rejects.toThrow(`${missing} must be defined`);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([{}, { url: '' }, { url: 42 }])(
  'malformed login responses fail without exposing their content',
  async (body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body));
    await expect(new PermitElements().login(bearer)).rejects.toThrow('Error while trying to login');
    expect(console.error).not.toHaveBeenCalled();
  },
);

const LOGIN_FAILED =
  "Error while trying to login, make sure that you've created a login as route in your " +
  'application and passed the right credentials';

function refuse(body: unknown, status = 400) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body, { status }));
}

test.each([
  { body: { message: 'from message', title: 'a title' }, reason: 'from message' },
  { body: { detail: 'from detail' }, reason: 'from detail' },
  { body: { error: 'from error', message: 'from message' }, reason: 'from error' },
  { body: { error: { code: 1 }, message: '', detail: 'from detail' }, reason: 'from detail' },
  { body: { message: 'x'.repeat(301) }, reason: 'x'.repeat(300) },
])("a refused frontendOnly login shows Permit's reason, case %#", async ({ body, reason }) => {
  refuse(body);
  await expect(new PermitElements().login(frontend)).rejects.toThrow(
    new Error(`Error while trying to login: ${reason}`),
  );
  expect(console.error).not.toHaveBeenCalled();
});

test('a frontendOnly answer without an address shows its reason', async () => {
  refuse({ redirect_url: null, error: 'User not found' }, 200);
  await expect(new PermitElements().login(frontend)).rejects.toThrow(
    new Error('Error while trying to login: User not found'),
  );
});

test.each([
  { detail: [{ loc: ['body', 'user_jwt'], msg: 'bad value', input: userJwt }] },
  { detail: { user_jwt: userJwt }, error: 42, message: null },
  {},
  [],
  null,
  'text',
])('a refused frontendOnly login shows only a reason that is a text, case %#', async (body) => {
  refuse(body, 422);
  await expect(new PermitElements().login(frontend)).rejects.toThrow(new Error(LOGIN_FAILED));
});

test('a frontendOnly refusal whose body never ends is reported after 2 seconds', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(stalled(400));
  const login = expect(new PermitElements().login(frontend)).rejects.toThrow(
    new Error(LOGIN_FAILED),
  );
  await vi.advanceTimersByTimeAsync(2000);
  await login;
  expect(vi.getTimerCount()).toBe(0);
});

test.each([bearer, header, { ...browser, token }])(
  "$loginMethod does not show the text of the app's own login route",
  async (options) => {
    refuse({ message: 'from the login route' });
    await expect(new PermitElements().login(options)).rejects.toThrow(new Error(LOGIN_FAILED));
  },
);
