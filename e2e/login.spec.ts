import { expect } from '@playwright/test';

import {
  addFrame,
  expectNothingSent,
  login,
  logins,
  logout,
  notHttp,
  received,
  test,
} from '#e2e/fixtures';
import {
  API,
  APP,
  AUTH,
  EMBED,
  ENV_ID,
  FOREIGN,
  FRONTEND_LOGIN,
  html,
  json,
  LOGIN_PAGE,
  LOGOUT,
  redirect,
  refusalPage,
  type Reply,
} from '#e2e/stand-in';

const expired = json({ detail: 'Invalid authorization token.' }, 401);

function refused(name: string): object {
  return { rejected: { name: 'Error', message: `login: ${name} must be an http(s) URL` } };
}

test.beforeEach(({ page }) => page.goto(APP));

test('a cookie login opens the login route in a frame', async ({ page, standIn }) => {
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toEqual([`GET ${APP}/login`, `GET ${LOGIN_PAGE}`]);
  expect(standIn.received[0]?.url.search).toBe('?tenant=east');
});

test('a bearer login sends its token, and a later header login only its headers', async ({
  page,
  standIn,
}) => {
  const [bearer, header] = [logins.bearer(standIn), logins.header(standIn)];
  expect(await login(page, 'bearer', bearer)).toEqual({ value: true });
  expect(await logout(page, standIn)).toEqual({ value: true });
  expect(await login(page, 'header', header)).toEqual({ value: true });

  const requests = [`POST ${APP}/login`, `GET ${LOGIN_PAGE}`];
  expect(standIn.requests).toEqual([...requests, `GET ${LOGOUT}`, ...requests]);
  const [first, second] = standIn.received.filter(({ route }) => route === `POST ${APP}/login`);
  expect(first?.headers.authorization).toBe(`Bearer ${bearer.token}`);
  expect(first?.headers).not.toHaveProperty('x-demo-session');
  expect(second?.headers).not.toHaveProperty('authorization');
  expect(second?.headers['x-demo-session']).toBe(header.headers?.['X-Demo-Session']);
  for (const request of [first, second]) {
    expect(JSON.parse(request?.body ?? '')).toEqual({ tenant: 'east' });
  }
});

test("a login request takes the page's cookies to another origin", async ({ page, standIn }) => {
  standIn.once(`POST ${AUTH}/login`, json({ url: standIn.loginAddress('alice', 'east') }));
  const options = { ...logins.cookie(), loginUrl: `${AUTH}/login`, headers: {} };
  expect(await login(page, 'header', options)).toEqual({ value: true });
  expect(standIn.requests).toEqual([`POST ${AUTH}/login`, `GET ${LOGIN_PAGE}`]);
  expect(standIn.received[0]?.headers.cookie).toMatch(/^app_session=\w+$/u);
});

test('a frontendOnly login sends the JWT in the body to Permit', async ({ page, standIn }) => {
  const options = logins.frontendOnly(standIn);
  expect(await login(page, 'frontendOnly', options)).toEqual({ value: true });
  expect(standIn.requests).toEqual([`POST ${FRONTEND_LOGIN}`, `GET ${LOGIN_PAGE}`]);
  const [request] = standIn.received;
  expect(request?.url.search).toBe('');
  expect(request?.headers).not.toHaveProperty('authorization');
  expect(JSON.parse(request?.body ?? '')).toEqual({
    tenant_id: 'east',
    user_jwt: options.userJwt,
  });
});

test('a private browser login gives the token to the element only', async ({ page, standIn }) => {
  standIn.on(`GET ${FOREIGN}/`, () =>
    html("<body><script>onmessage = () => document.body.append('heard')</script>quiet"),
  );
  const foreign = await addFrame(page, `${FOREIGN}/`);
  await expect(foreign).toHaveText('quiet');
  const elementIframeUrl = `${EMBED}/element?envId=${ENV_ID}&elementsToken=true`;
  const element = await addFrame(page, elementIframeUrl);
  await expect(element).toHaveText('waiting for a token');
  const token = standIn.credential('alice', 'bearer token');
  const options = { loginUrl: '/element-token', tenant: 'east', token, elementIframeUrl };
  expect(await login(page, 'supportsPrivateBrowser', options)).toEqual({ value: true });
  await page.clock.runFor(1000);
  await expect(element).toHaveText('alice in east');
  await expect(foreign).toHaveText('quiet');
  expect(standIn.requests).toEqual([`GET ${FOREIGN}/`, `POST ${APP}/element-token`]);
});

test('two logins at once share one session', async ({ page, standIn }) => {
  const attempts = [login(page, 'cookie', logins.cookie()), login(page, 'cookie', logins.cookie())];
  expect(await Promise.all(attempts)).toEqual([{ value: true }, { value: true }]);
  expect(standIn.requests).toEqual([`GET ${APP}/login`, `GET ${LOGIN_PAGE}`]);
});

for (const method of ['cookie', 'frontendOnly'] as const) {
  test(`a refused ${method} login rejects with Permit's reason`, async ({ page, standIn }) => {
    const reason = 'User not found: "alice" (100%)';
    const address = refusalPage(reason);
    standIn.once(`GET ${APP}/login`, redirect(address));
    standIn.once(`POST ${FRONTEND_LOGIN}`, json({ error: reason, redirect_url: address }));
    const options = { ...logins[method](standIn), trustedOrigins: [EMBED] };
    expect(await login(page, method, options)).toEqual({ rejected: reason });
  });
}

test('a login route that fails rejects the login', async ({ page, standIn }) => {
  standIn.once(`POST ${APP}/login`, json({}, 500));
  expect(await login(page, 'bearer', logins.bearer(standIn))).toEqual({
    rejected: { name: 'Error', message: expect.stringContaining('Error while trying to login') },
  });
  expect(standIn.requests).toEqual([`POST ${APP}/login`]);
});

test('a login request without an answer ends after 10 seconds', async ({ page, standIn }) => {
  standIn.once(`POST ${APP}/login`, 'never');
  const attempt = login(page, 'bearer', logins.bearer(standIn));
  await received(standIn, `POST ${APP}/login`);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual({
    rejected: { name: 'Error', message: expect.stringContaining('longer than 10 seconds') },
  });
});

for (const [name, reply] of Object.entries<Reply>({
  'never answers': 'never',
  'refuses its link': expired,
})) {
  test(`a login page that ${name} ends the login, and the next one works`, async ({
    page,
    standIn,
  }) => {
    standIn.once(`GET ${LOGIN_PAGE}`, reply);
    const attempt = login(page, 'cookie', logins.cookie());
    await received(standIn, `GET ${LOGIN_PAGE}`);
    await page.clock.fastForward(10_000);
    expect(await attempt).toEqual({ rejected: { name: 'Error', message: expect.any(String) } });
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  });
}

test('a login page may take 9 seconds to answer', async ({ page, standIn }) => {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${APP}/login`, promise);
  const attempt = login(page, 'cookie', logins.cookie());
  await received(standIn, `GET ${APP}/login`);
  await page.clock.fastForward(9000);
  resolve(redirect(standIn.loginAddress('alice', 'east')));
  expect(await attempt).toEqual({ value: true });
});

test('a login page without an answer ends the login 3 seconds after it loaded', async ({
  page,
  standIn,
}) => {
  const loads = await page.evaluateHandle(() => {
    const types: string[] = [];
    document.addEventListener('load', ({ type }) => types.push(type), true);
    return types;
  });
  standIn.once(`GET ${LOGIN_PAGE}`, expired);
  const attempt = login(page, 'cookie', logins.cookie());
  await expect.poll(() => loads.jsonValue()).toHaveLength(1);
  await page.clock.fastForward(2999);
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.clock.fastForward(1);
  expect(await attempt).toEqual({
    rejected: {
      name: 'Error',
      message:
        'The login page gave no answer: the login route did not redirect to ' +
        "Permit's login address, the login link was used or has expired, or permitApiUrl does " +
        'not name this deployment.',
    },
  });
});

test("a refused frontendOnly request shows Permit's reason", async ({ page, standIn }) => {
  standIn.once(`POST ${FRONTEND_LOGIN}`, json({ message: 'The token has expired' }, 400));
  expect(await login(page, 'frontendOnly', logins.frontendOnly(standIn))).toEqual({
    rejected: { name: 'Error', message: expect.stringContaining('The token has expired') },
  });
});

test('a login while connected warns once', async ({ page, printed }) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  }
  expect(printed).toEqual([expect.stringMatching(/^warning: .*logout\(\)/u)]);
});

test('the tenant joins the query of loginUrl, and the rest stays as it is', async ({
  page,
  standIn,
}) => {
  const options = { ...logins.cookie(), loginUrl: '/login?next=a%20b~*&embed#top' };
  expect(await login(page, 'cookie', options)).toEqual({ value: true });
  expect(standIn.received[0]?.url.search).toBe('?next=a%20b~*&embed&tenant=east');
});

for (const address of notHttp) {
  test(`login refuses the address ${address}`, async ({ page, standIn }) => {
    for (const method of ['cookie', 'bearer', 'header', 'supportsPrivateBrowser'] as const) {
      const options = { ...logins.cookie(), token: '', headers: {}, elementIframeUrl: '/element' };
      expect(await login(page, method, { ...options, loginUrl: address })).toEqual(
        refused('loginUrl'),
      );
    }
    const options = { loginUrl: '/element-token', tenant: 'east', elementIframeUrl: address };
    expect(await login(page, 'supportsPrivateBrowser', options)).toEqual(
      refused('elementIframeUrl'),
    );

    // The address that a login route answers with has the same rule.
    standIn.once(`POST ${APP}/login`, json({ url: address }));
    expect(await login(page, 'bearer', logins.bearer(standIn))).toEqual(
      refused("the address in the login route's answer"),
    );
    standIn.once(`POST ${FRONTEND_LOGIN}`, json({ error: null, redirect_url: address }));
    expect(await login(page, 'frontendOnly', logins.frontendOnly(standIn))).toEqual(
      refused("the address in Permit's answer"),
    );
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
    // The logins with a refused option sent nothing.
    expect(standIn.requests).toEqual([
      `POST ${APP}/login`,
      `POST ${FRONTEND_LOGIN}`,
      `GET ${APP}/login`,
      `GET ${LOGIN_PAGE}`,
    ]);
  });
}

test('a login route can answer with a path on the page’s origin', async ({ page, standIn }) => {
  standIn.once(`POST ${APP}/login`, json({ url: '/login?tenant=east' }));
  expect(await login(page, 'bearer', logins.bearer(standIn))).toEqual({ value: true });
});

test('a slash at the end of permitApiUrl is dropped', async ({ page, standIn }) => {
  const options = { ...logins.frontendOnly(standIn), permitApiUrl: `${API}/` };
  expect(await login(page, 'frontendOnly', options)).toEqual({ value: true });
  expect(standIn.requests).toEqual([`POST ${FRONTEND_LOGIN}`, `GET ${LOGIN_PAGE}`]);
});

test('an environment key is refused before a request', async ({ page, standIn }) => {
  const options = { ...logins.frontendOnly(standIn), envId: 'production' };
  expect(await login(page, 'frontendOnly', options)).toEqual({
    rejected: {
      name: 'Error',
      message: expect.stringContaining("envId must be the environment's id, not its key"),
    },
  });
  await expectNothingSent(page, standIn);
});
