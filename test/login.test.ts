import { beforeEach, describe, expect, test, vi } from 'vitest';

import { namedOrigin } from '#src/deployment';
import type { ElementsError } from '#src/errors';
import { login } from '#src/login';
import { createPageState, type PageState } from '#src/session';
import type { DeploymentOptions, LoginOptions } from '#src/types';
import { answerRequests, type SentRequest, sentRequests, useNetwork } from '#test/support/network';
import {
  addContainer,
  DASHED_ENV_ID,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  FakeWindow,
  frames,
  listenerCount,
  onlyFrame,
  OTHER_ENV_ORIGIN,
  PAGE_URL,
  pass,
  postToPage,
  settle,
  usePage,
} from '#test/support/page';

const LOGIN_URL = 'https://app.example.com/login';
const FRONTEND_URL = `https://api.permit.io/v2/auth/${ENV_ID}/elements_fe_login_as`;
const LOGIN_PAGE = `${ENV_ORIGIN}/v2/auth/login_elements?token=one-time`;
const REFUSAL_PAGE = `${EMBED_ORIGIN}/static/embed_error.html?error=User not found`;
const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };
const BEARER = { authorization: 'Bearer CREDENTIAL' };
const FOREIGN = 'https://evil.example';

const cookie = { loginMethod: 'cookie', loginUrl: LOGIN_URL } as const;
const bearer = { loginMethod: 'bearer', loginUrl: LOGIN_URL, token: 'CREDENTIAL' } as const;
const header = {
  loginMethod: 'header',
  loginUrl: LOGIN_URL,
  headers: { 'X-Auth': 'CREDENTIAL' },
} as const;
const frontendOnly = {
  loginMethod: 'frontendOnly',
  userJwt: 'CREDENTIAL',
  envId: DASHED_ENV_ID,
  tenant: 'acme',
} as const;
const privateBrowser = { loginMethod: 'supportsPrivateBrowser', loginUrl: LOGIN_URL } as const;

/** A path is one that forwards to the cloud, whose embedUrl stays. */
function deploymentAt(permitApiUrl: string): DeploymentOptions {
  return permitApiUrl.startsWith('/')
    ? { permitApiUrl }
    : { permitApiUrl, embedUrl: 'https://embed.example.com' };
}

const success = { message_type: 'loaded', success: true, me: { actor: { key: 'alice' } } };
const refusal = { success: false, error: 'User%20not%20found.%20user_id=alice' };

const endSession = vi.fn<(origin: string) => Promise<boolean>>();
let page: PageState;

usePage();
useNetwork();
beforeEach(() => {
  endSession.mockReset().mockResolvedValue(true);
  page = createPageState(endSession);
});

/** Calls login() and lets it run until it waits for its frame. Keeps how it settled. */
async function start(options: LoginOptions) {
  const call: { value?: true; error?: ElementsError } = {};
  void login(page, options).then(
    (value) => {
      call.value = value;
    },
    (error: ElementsError) => {
      call.error = error;
    },
  );
  await settle();
  return call;
}

/** Answers every request as a login route and as Permit do when they accept. */
function acceptWith(address: unknown): void {
  answerRequests(() => Response.json({ url: address, redirect_url: address, error: null }));
}

function posted(url: string, headers: Record<string, string>, body: string): SentRequest {
  const fixed = { method: 'POST', credentials: 'include', redirect: 'follow' };
  return { url, ...fixed, headers: { ...JSON_HEADERS, ...headers }, body };
}

describe('what is sent', () => {
  test.each<{ name: string; options: LoginOptions; expected: SentRequest }>([
    {
      name: 'bearer',
      options: { ...bearer, tenant: 'acme' },
      expected: posted(LOGIN_URL, BEARER, '{"tenant":"acme"}'),
    },
    {
      name: 'bearer without a tenant',
      options: bearer,
      expected: posted(LOGIN_URL, BEARER, '{}'),
    },
    {
      name: 'bearer, with a login route on another origin,',
      options: { ...bearer, loginUrl: 'https://auth.example.net/login' },
      expected: posted('https://auth.example.net/login', BEARER, '{}'),
    },
    {
      name: 'bearer, with a path as its login route,',
      options: { ...bearer, loginUrl: '/login?a=b%20c' },
      expected: posted(`${PAGE_URL}login?a=b%20c`, BEARER, '{}'),
    },
    {
      name: 'header',
      options: { ...header, tenant: 'acme' },
      expected: posted(LOGIN_URL, { 'x-auth': 'CREDENTIAL' }, '{"tenant":"acme"}'),
    },
    {
      name: 'header with its own Accept and Content-Type',
      options: { ...header, headers: { ACCEPT: 'text/plain', 'content-type': 'text/json' } },
      expected: posted(LOGIN_URL, { accept: 'text/plain', 'content-type': 'text/json' }, '{}'),
    },
    {
      name: 'frontendOnly',
      options: frontendOnly,
      expected: {
        ...posted(FRONTEND_URL, {}, '{"tenant_id":"acme","user_jwt":"CREDENTIAL"}'),
        redirect: 'error',
      },
    },
    {
      name: 'private browser, with a token,',
      options: { ...privateBrowser, tenant: 'acme', token: 'CREDENTIAL' },
      expected: posted(LOGIN_URL, BEARER, '{"tenant":"acme"}'),
    },
    {
      name: 'private browser, with headers,',
      options: { ...privateBrowser, headers: header.headers },
      expected: posted(LOGIN_URL, { 'x-auth': 'CREDENTIAL' }, '{}'),
    },
    {
      name: 'private browser, with neither,',
      options: privateBrowser,
      expected: posted(LOGIN_URL, {}, '{}'),
    },
  ])('a $name login posts one request', async ({ options, expected }) => {
    answerRequests(() => new Response(null, { status: 401 }));
    await start(options);

    expect(sentRequests()).toEqual([expected]);
    expect(frames()).toEqual([]);
  });

  test.each([
    ['https://permit.example.com/', 'https://permit.example.com'],
    ['http://localhost:8000', 'http://localhost:8000'],
    ['https://example.com/permit/', 'https://example.com/permit'],
    ['/permit-api', `${PAGE_URL}permit-api`],
  ])('with the permitApiUrl %s a frontendOnly login posts to %s', async (permitApiUrl, base) => {
    await start({ ...frontendOnly, ...deploymentAt(permitApiUrl) });

    expect(sentRequests()).toMatchObject([
      { url: `${base}/v2/auth/${ENV_ID}/elements_fe_login_as` },
    ]);
  });

  test.each([
    [LOGIN_URL, 'acme', `${LOGIN_URL}?tenant=acme`],
    ['/login?a=1', 't&x=1', '/login?a=1&tenant=t%26x%3D1'],
    ['/login?a=1#top?x', 'acme corp', '/login?a=1&tenant=acme%20corp#top?x'],
    ['/login#top?x', 'acme', '/login?tenant=acme#top?x'],
    // The app can have signed its query, so that has to arrive as it is.
    ['/login?embed&to=a%20b~*&sig=x+y', 'acme', '/login?embed&to=a%20b~*&sig=x+y&tenant=acme'],
    ['/login?a=b%20c#top', undefined, '/login?a=b%20c#top'],
  ])('a cookie login at %s for the tenant %s opens %s', async (loginUrl, tenant, opened) => {
    await start({ loginUrl, tenant });

    expect(onlyFrame()).toMatchObject({ src: opened, referrerPolicy: '' });
    expect(sentRequests()).toEqual([]);
  });

  test.each([bearer, header, frontendOnly])(
    'an accepted $loginMethod login opens the answered address',
    async (options) => {
      acceptWith(LOGIN_PAGE);
      await start(options);

      expect(onlyFrame()).toMatchObject({ src: LOGIN_PAGE, referrerPolicy: 'no-referrer' });
      expect(sentRequests()).toHaveLength(1);
    },
  );

  test('an answered address without // is not opened as a path on the page', async () => {
    acceptWith(LOGIN_PAGE.replace('//', ''));
    await start(bearer);

    expect(new URL(onlyFrame().src, PAGE_URL).href).toBe(LOGIN_PAGE);
  });

  test('options that are not valid send nothing', async () => {
    const call = await start({ ...bearer, token: '' });

    expect(call.error).toMatchObject({ name: 'ElementsError', code: 'INVALID_OPTIONS' });
    expect(sentRequests()).toEqual([]);
    expect(frames()).toEqual([]);
  });
});

describe('a login that succeeds', () => {
  test.each([cookie, bearer, header, frontendOnly])(
    'a $loginMethod login opens the session on the origin that answered',
    async (options) => {
      acceptWith(LOGIN_PAGE);
      const call = await start(options);
      expect(page.session()).toBeUndefined();
      onlyFrame().say(ENV_ORIGIN, success);
      await settle();

      expect(call).toEqual({ value: true });
      expect(page.session()).toEqual({ kind: 'cookie', origin: ENV_ORIGIN });
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  test('a private browser login keeps the token, and opens no frame', async () => {
    answerRequests(() => Response.json({ url: 'ELEMENT-TOKEN' }));

    await expect(start(privateBrowser)).resolves.toEqual({ value: true });
    expect(page.session()).toEqual({ kind: 'token', token: 'ELEMENT-TOKEN' });
  });

  test('a private browser login refuses the redirect_url in place of a token', async () => {
    answerRequests(() => Response.json({ url: LOGIN_PAGE }));

    const { error } = await start(privateBrowser);
    expect(error).toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    expect(error?.message).toContain('element_bearer_token');
    expect(error?.message).not.toContain('one-time');
    expect(page.session()).toBeUndefined();
  });

  test.each([cookie, bearer, header, frontendOnly, privateBrowser])(
    'a $loginMethod login names the deployment of later calls before it ends, and when it fails',
    async (options) => {
      const deployment = deploymentAt('https://api.example.com');
      answerRequests(() => new Response(null, { status: 500 }));
      const call = start({ ...options, ...deployment });
      expect(page.deployment()).toEqual(deployment);

      await call;
      await pass(10_000);
      expect(page.session()).toBeUndefined();
      expect(page.deployment()).toEqual(deployment);

      await start({ ...options, permitApiUrl: 'ftp://api.example.com' });
      expect(page.deployment()).toEqual(deployment);
    },
  );

  describe.each([cookie, bearer, frontendOnly])('a $loginMethod login', (options) => {
    test.each([
      { permitApiUrl: 'https://app.example.com/permit-api' },
      { permitApiUrl: 'https://proxy.example.com/permit-api', embedUrl: EMBED_ORIGIN },
    ])("with %j has its session at Permit's cloud, as the calls after it", async (addresses) => {
      acceptWith(`${ENV_ORIGIN}/login`);
      const call = await start({ ...options, ...addresses });
      onlyFrame().say(ENV_ORIGIN, success);
      await settle();

      expect(call).toEqual({ value: true });
      expect(namedOrigin({ envId: ENV_ID }, page.deployment())).toBe(ENV_ORIGIN);
      expect(namedOrigin({ envId: ENV_ID, ...addresses }, {})).toBe(ENV_ORIGIN);
    });

    test.each([
      ['https://api.example.com', `https://${ENV_ID}.embed.api.example.com`],
      ['http://localhost:8000', 'http://localhost:8000'],
      ['/permit-api', ENV_ORIGIN],
    ])('with the permitApiUrl %s has its session on %s', async (permitApiUrl, origin) => {
      acceptWith(`${origin}/login`);
      const call = await start({ ...options, ...deploymentAt(permitApiUrl) });
      onlyFrame().say(origin, success);
      await settle();

      expect(call).toEqual({ value: true });
      expect(page.session()).toEqual({ kind: 'cookie', origin });
    });
  });
});

describe('who may answer', () => {
  test.each([
    { options: cookie, other: 'https://api.permit.io' },
    { options: bearer, other: OTHER_ENV_ORIGIN },
    { options: header, other: OTHER_ENV_ORIGIN },
    { options: frontendOnly, other: OTHER_ENV_ORIGIN },
  ])('a $options.loginMethod login takes no answer from $other', async ({ options, other }) => {
    acceptWith(LOGIN_PAGE);
    const call = await start(options);
    const frame = onlyFrame();
    for (const origin of [other, FOREIGN, 'null', new URL(PAGE_URL).origin]) {
      frame.say(origin, success);
      frame.say(origin, refusal);
    }
    await settle();
    expect(call).toEqual({});
    frame.say(ENV_ORIGIN, success);
    await settle();

    expect(call).toEqual({ value: true });
  });

  test('a cookie login takes the answer of any environment', async () => {
    const call = await start(cookie);
    onlyFrame().say(OTHER_ENV_ORIGIN, success);
    await settle();

    expect(call).toEqual({ value: true });
    expect(page.session()).toEqual({ kind: 'cookie', origin: OTHER_ENV_ORIGIN });
  });

  test('nobody but the login frame answers', async () => {
    const call = await start(cookie);
    for (const source of [new FakeWindow(), globalThis.window, null]) {
      postToPage({ source, origin: ENV_ORIGIN, data: success });
      postToPage({ source, origin: ENV_ORIGIN, data: refusal });
    }
    await settle();

    expect(call).toEqual({});
  });

  test('a login frame that has moved on to a foreign page gives no answer', async () => {
    const call = await start(cookie);
    const frame = onlyFrame();
    frame.load();
    frame.say(FOREIGN, success);
    frame.say(FOREIGN, refusal);
    await pass(3000);

    expect(call.error).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(page.session()).toBeUndefined();
  });

  test.each([
    null,
    undefined,
    'success',
    true,
    [],
    {},
    { success: 'true' },
    { success: 1 },
    { success: null, error: 'x' },
    { message_type: 'loaded' },
  ])('the message %j is no answer', async (data) => {
    const call = await start(cookie);
    onlyFrame().say(ENV_ORIGIN, data);
    onlyFrame().say(EMBED_ORIGIN, data);
    await settle();

    expect(call).toEqual({});
  });
});

describe('a login that Permit refuses', () => {
  test.each([cookie, bearer, header, frontendOnly])(
    'the login frame of a $loginMethod login says why',
    async (options) => {
      acceptWith(REFUSAL_PAGE);
      const call = await start(options);
      const frame = onlyFrame();
      frame.say(FOREIGN, { success: false, error: 'forged' });
      frame.say(EMBED_ORIGIN, success);
      frame.say(EMBED_ORIGIN, refusal);
      await settle();

      expect(call.error).toMatchObject({
        name: 'ElementsError',
        code: 'USER_NOT_FOUND',
        message: 'User not found. user_id=alice',
        status: undefined,
      });
      expect(page.session()).toBeUndefined();
      expect(frames()).toEqual([]);
    },
  );

  test('the origin of the environment may refuse too', async () => {
    const call = await start(cookie);
    onlyFrame().say(ENV_ORIGIN, { success: false, error: 'expired' });
    await settle();

    expect(call.error).toMatchObject({ code: 'LOGIN_REFUSED', message: 'expired' });
  });

  test("only the deployment's own embedUrl refuses", async () => {
    const embedUrl = 'https://embed.example.com/ui';
    const call = await start({ ...cookie, permitApiUrl: 'https://api.example.com', embedUrl });
    onlyFrame().say(EMBED_ORIGIN, { success: false, error: 'not yours' });
    onlyFrame().say('https://embed.example.com', { success: false, error: 'yours' });
    await settle();

    expect(call.error).toMatchObject({ message: 'yours' });
  });

  test.each([
    ['50%off', '50%off'],
    ['50%cat%20food', '50%cat food'],
    ['100%', '100%'],
    ['%C3%BCn%C3%AF%2F%25', 'ünï/%'],
  ])('a frame that posts the key %j is read as %j', async (spelled, key) => {
    const call = await start(cookie);
    onlyFrame().say(EMBED_ORIGIN, { success: false, error: `User%20not%20found.%20id=${spelled}` });
    await settle();

    expect(call.error).toMatchObject({
      code: 'USER_NOT_FOUND',
      message: `User not found. id=${key}`,
    });
  });

  const NO_REASON = 'Permit did not accept the login and gave no reason.';
  const REASONS: [code: string, message: string, reason: unknown][] = [
    ['USER_NOT_FOUND', 'User not found', 'User not found'],
    ['TENANT_NOT_FOUND', 'Tenant not found. tenant_id=acme', 'Tenant not found. tenant_id=acme'],
    ['FORBIDDEN_ACCESS', 'Forbidden access, found=read.', 'Forbidden access, found=read.'],
    ['LOGIN_REFUSED', 'No User not found', 'No User not found'],
    ['LOGIN_REFUSED', '50% off', '50% off'],
    ['LOGIN_REFUSED', 'x'.repeat(300), 'x'.repeat(301)],
    ['LOGIN_REFUSED', NO_REASON, ''],
    ['LOGIN_REFUSED', NO_REASON, undefined],
    ['LOGIN_REFUSED', NO_REASON, { user_jwt: 'CREDENTIAL' }],
  ];

  test.each(REASONS)('%s for a reason of the frame, case %#', async (code, message, error) => {
    const call = await start(cookie);
    onlyFrame().say(EMBED_ORIGIN, { success: false, error });
    await settle();

    expect(call.error).toMatchObject({ code, message, status: undefined });
  });

  test.each(REASONS)('%s for a reason of an error answer, case %#', async (...row) => {
    const [code, message, reason] = row;
    answerRequests(() => Response.json({ message: reason }, { status: 404 }));
    const call = await start(frontendOnly);

    expect(call.error).toMatchObject({ code, message, status: 404 });
    expect(frames()).toEqual([]);
  });

  test.each([
    [{ error: 'first', message: 'second', detail: 'third' }, 'first'],
    [{ error: { code: 1 }, message: '', detail: 'third' }, 'third'],
    [{ detail: [{ loc: ['body', 'user_jwt'], input: 'CREDENTIAL' }] }, NO_REASON],
    [null, NO_REASON],
    ['CREDENTIAL', NO_REASON],
  ])('the error answer %j gives the text %s', async (body, message) => {
    answerRequests(() => Response.json(body, { status: 422 }));
    const call = await start(frontendOnly);

    expect(call.error).toMatchObject({ code: 'LOGIN_REFUSED', message, status: 422 });
  });

  test('a refusal in a successful answer opens no frame', async () => {
    const error = 'Tenant not found';
    answerRequests(() => Response.json({ token: null, error, redirect_url: REFUSAL_PAGE }));
    const call = await start(frontendOnly);

    expect(call.error).toMatchObject({ code: 'TENANT_NOT_FOUND', message: error, status: 200 });
    expect(frames()).toEqual([]);
  });

  test('a refusal whose body stalls is still a refusal', async () => {
    answerRequests(() => new Response(new ReadableStream(), { status: 403 }));
    const call = await start(frontendOnly);
    await pass(2000);

    expect(call.error).toMatchObject({ code: 'LOGIN_REFUSED', message: NO_REASON, status: 403 });
  });
});

describe('a login route that gives no address', () => {
  const posting: LoginOptions[] = [
    bearer,
    header,
    { ...privateBrowser, token: 'CREDENTIAL' },
    { ...privateBrowser, headers: header.headers },
  ];

  test.each(posting)('$loginMethod: an error answer refuses the login', async (options) => {
    // The text is the app's own, and can repeat the request.
    answerRequests(() => Response.json({ message: 'User not found CREDENTIAL' }, { status: 401 }));
    const call = await start(options);

    expect(call.error).toMatchObject({ code: 'LOGIN_REFUSED', status: 401 });
    expect(call.error?.message).toContain('401');
    expect(call.error?.message).not.toContain('CREDENTIAL');
    expect(frames()).toEqual([]);
  });

  describe.each([...posting, frontendOnly])('$loginMethod', (options) => {
    test.each([{}, { url: '', redirect_url: '' }, { url: 5, redirect_url: ['x'] }, null, 'x'])(
      'the successful answer %j has no address or token',
      async (body) => {
        answerRequests(() => Response.json(body, { status: 201 }));
        const call = await start(options);

        expect(call.error).toMatchObject({ code: 'INVALID_RESPONSE', status: 201 });
        expect(frames()).toEqual([]);
      },
    );
  });

  describe.each([bearer, header, frontendOnly])('$loginMethod', (options) => {
    test.each([
      `${FOREIGN}/login`,
      `${LOGIN_URL}/next`,
      '/login/next',
      'https://api.permit.io/login',
      // oxlint-disable-next-line no-script-url -- It must be refused.
      'javascript:alert(1)',
    ])('the address %s is refused', async (address) => {
      acceptWith(address);
      const call = await start(options);

      expect(call.error).toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
      expect(call.error?.message).toMatch(/redirect_url of loginAs.*permitApiUrl and embedUrl/u);
      expect(frames()).toEqual([]);
    });
  });

  test("a frontendOnly login refuses another environment's address", async () => {
    acceptWith(`${OTHER_ENV_ORIGIN}/login`);

    await expect(start(frontendOnly)).resolves.toMatchObject({
      error: { code: 'INVALID_RESPONSE' },
    });
  });

  test.each([bearer, header, frontendOnly, privateBrowser])(
    '$loginMethod: a request without an answer fails the login',
    async (options) => {
      await expect(start(options)).resolves.toMatchObject({ error: { code: 'REQUEST_FAILED' } });

      answerRequests(() => new Promise(() => {}));
      const call = await start(options);
      await pass(9999);
      expect(call).toEqual({});
      await pass(1);
      expect(call.error).toMatchObject({ code: 'TIMEOUT' });
    },
  );
});

describe('a login frame without an answer', () => {
  test('ends the login after 10 seconds', async () => {
    const call = await start(cookie);
    await pass(9999);
    expect(call).toEqual({});
    await pass(1);

    expect(call.error).toMatchObject({ code: 'TIMEOUT', status: undefined });
    // Firefox reports no load for a page that the policy blocks, so such a login ends here.
    expect(call.error?.message).toContain('Content-Security-Policy');
    expect(frames()).toEqual([]);
  });

  test('ends the login 3 seconds after a page has loaded in it', async () => {
    const call = await start(cookie);
    onlyFrame().load();
    await pass(2999);
    expect(call).toEqual({});
    await pass(1);

    expect(call.error).toMatchObject({ code: 'INVALID_RESPONSE', status: undefined });
  });

  test('may answer after 9 seconds', async () => {
    const call = await start(cookie);
    await pass(9000);
    onlyFrame().say(ENV_ORIGIN, success);
    await settle();

    expect(call).toEqual({ value: true });
  });

  test('ends the login at once when the page removes it', async () => {
    const call = await start(cookie);
    onlyFrame().remove();
    await settle();

    expect(call.error).toMatchObject({ code: 'UNSUPPORTED_ENVIRONMENT' });
  });

  test('may move in the page', async () => {
    const call = await start(cookie);
    const frame = onlyFrame();
    addContainer().append(frame as unknown as Node);
    await settle();
    frame.say(ENV_ORIGIN, success);
    await settle();

    expect(call).toEqual({ value: true });
  });
});

describe('several calls', () => {
  test('two logins at once both log in, one after the other', async () => {
    const first = await start({ ...cookie, tenant: 'east' });
    const second = await start({ ...cookie, tenant: 'west' });
    const firstFrame = onlyFrame();
    expect(firstFrame.src).toContain('east');
    firstFrame.say(ENV_ORIGIN, success);
    await settle();

    expect(first).toEqual({ value: true });
    expect(second).toEqual({});
    expect(page.session()).toBeUndefined();
    expect(onlyFrame().src).toContain('west');
    onlyFrame().say(ENV_ORIGIN, success);
    await settle();
    expect(second).toEqual({ value: true });
    expect(page.session()).toEqual({ kind: 'cookie', origin: ENV_ORIGIN });
  });

  test('a login sends nothing while a logout runs', async () => {
    const running = await start(cookie);
    onlyFrame().say(ENV_ORIGIN, success);
    await settle();
    expect(running).toEqual({ value: true });
    let finish!: (isEnded: boolean) => void;
    endSession.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    acceptWith(LOGIN_PAGE);

    const loggedOut = page.logOut(() => {});
    await start(bearer);
    expect(sentRequests()).toEqual([]);
    finish(true);
    await loggedOut;
    await settle();
    expect(sentRequests()).toHaveLength(1);
  });

  test('a second login that is refused leaves no session, and the first to end', async () => {
    await start(cookie);
    onlyFrame().say(ENV_ORIGIN, success);
    await settle();
    const second = await start(cookie);
    onlyFrame().say(EMBED_ORIGIN, refusal);
    await settle();

    expect(second.error).toMatchObject({ code: 'USER_NOT_FOUND' });
    expect(page.session()).toBeUndefined();
    await page.logOut(() => {});
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN]]);
  });

  test('a late answer of an earlier login frame does not count for the next login', async () => {
    await start(cookie);
    const { contentWindow: source } = onlyFrame();
    await pass(10_000);
    const next = await start(cookie);
    postToPage({ source, origin: ENV_ORIGIN, data: success });
    await settle();

    expect(next).toEqual({});
  });

  test('each login has the options of its call, also when the app changes them later', async () => {
    acceptWith('ELEMENT-TOKEN');
    const options = { ...privateBrowser, tenant: 'east', headers: { 'X-Auth': 'ALICE' } };
    const first = login(page, options);
    options.tenant = 'west';
    options.headers['X-Auth'] = 'BOB';
    const second = login(page, options);
    options.headers['X-Auth'] = '';
    await Promise.all([first, second]);

    expect(sentRequests().map(({ headers, body }) => [headers['x-auth'], body])).toEqual([
      ['ALICE', '{"tenant":"east"}'],
      ['BOB', '{"tenant":"west"}'],
    ]);
  });

  test('each request has only the credentials of its own login', async () => {
    answerRequests(() => new Response(null, { status: 401 }));
    await start(bearer);
    await start(header);
    await start(privateBrowser);

    expect(sentRequests().map(({ headers }) => headers)).toEqual([
      { ...JSON_HEADERS, ...BEARER },
      { ...JSON_HEADERS, 'x-auth': 'CREDENTIAL' },
      JSON_HEADERS,
    ]);
  });
});
