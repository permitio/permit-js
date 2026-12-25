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
});

afterEach(() => {
  vi.restoreAllMocks();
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
