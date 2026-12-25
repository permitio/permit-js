import { expect, type Page } from '@playwright/test';

import { failure, login, logins, mount, received, test } from '#e2e/fixtures';
import {
  APP,
  AUTH,
  ENV_ID,
  FOREIGN,
  FRONTEND_LOGIN,
  json,
  LOGIN_PAGE,
  redirect,
  refusalPage,
  type Reply,
} from '#e2e/stand-in';

const expired = json({ detail: 'Invalid authorization token.' }, 401);

/** A redirect that a browser follows with the same method and body. */
function moved(location: string): Reply {
  return { status: 307, headers: { location } };
}

/** Gives the page a `<base>`. */
async function setBase(page: Page, address: string): Promise<void> {
  await page.evaluate((href) => {
    document.head.append(Object.assign(document.createElement('base'), { href }));
  }, address);
}

test.beforeEach(({ page }) => page.goto(APP));

test('a cookie login opens the login route in a frame, and each login() does', async ({
  page,
  standIn,
}) => {
  const requests = [`GET ${APP}/login`, `GET ${LOGIN_PAGE}`];
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toEqual(requests);
  expect(standIn.received[0]?.url.search).toBe('?tenant=east');
  expect(await page.evaluate(() => permit.elements.isConnected)).toBe(true);
  await expect(page.locator('iframe')).toHaveCount(0);

  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toEqual([...requests, ...requests]);
});

test('a bearer login sends its token, and a later header login only its headers', async ({
  page,
  standIn,
}) => {
  const [bearer, header] = [logins.bearer(standIn), logins.header(standIn)];
  expect(await login(page, 'bearer', bearer)).toEqual({ value: true });
  expect(await login(page, 'header', header)).toEqual({ value: true });

  const requests = [`POST ${APP}/login`, `GET ${LOGIN_PAGE}`];
  expect(standIn.requests).toEqual([...requests, ...requests]);
  const [first, firstPage, second] = standIn.received;
  expect(first?.headers.authorization).toBe(`Bearer ${bearer.token}`);
  expect(first?.headers).not.toHaveProperty('x-demo-session');
  expect(firstPage?.headers).not.toHaveProperty('referer');
  expect(second?.headers).not.toHaveProperty('authorization');
  expect(second?.headers['x-demo-session']).toBe(header.headers['X-Demo-Session']);
  for (const request of [first, second]) {
    expect(JSON.parse(request?.body ?? '')).toEqual({ tenant: 'east' });
  }
});

test("loginUrl follows the page's <base>, and the page's cookies go with it", async ({
  page,
  standIn,
}) => {
  await setBase(page, AUTH);
  standIn.once(`GET ${AUTH}/login`, redirect(standIn.loginAddress('alice', 'east')));
  standIn.once(`POST ${AUTH}/login`, json({ url: standIn.loginAddress('alice', 'east') }));
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(await login(page, 'header', { ...logins.cookie(), headers: {} })).toEqual({ value: true });
  expect(standIn.requests).toEqual([
    `GET ${AUTH}/login`,
    `GET ${LOGIN_PAGE}`,
    `POST ${AUTH}/login`,
    `GET ${LOGIN_PAGE}`,
  ]);
  for (const request of [standIn.received[0], standIn.received[2]]) {
    expect(request?.headers.cookie).toMatch(/^app_session=\w+$/u);
  }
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

test('of two logins at once the second waits for the first, and its user stays', async ({
  page,
  standIn,
}) => {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${APP}/login`, promise);
  const first = login(page, 'cookie', logins.cookie());
  const second = login(page, 'supportsPrivateBrowser', logins.supportsPrivateBrowser(standIn));
  await received(standIn, `GET ${APP}/login`);
  // A second login that did not wait would have sent its request before this answer.
  await page.evaluate(() => fetch('/'));
  expect(standIn.requests).toEqual([`GET ${APP}/login`]);

  resolve(redirect(standIn.loginAddress('bob', 'west')));
  expect(await Promise.all([first, second])).toEqual([{ value: true }, { value: true }]);
  expect(standIn.requests.slice(0, 3)).toEqual([
    `GET ${APP}/login`,
    `GET ${LOGIN_PAGE}`,
    `POST ${APP}/element-token`,
  ]);
  await expect(await mount(page)).toHaveText('alice in east');
});

for (const method of ['cookie', 'bearer', 'header', 'frontendOnly'] as const) {
  test(`a refused ${method} login rejects with Permit's reason`, async ({ page, standIn }) => {
    const reason = 'User not found. user_id=alice@example.test';
    const address = refusalPage(reason);
    standIn.once(`GET ${APP}/login`, redirect(address));
    standIn.once(`POST ${APP}/login`, json({ url: address }));
    // Only a frontendOnly login has a reason in the answer to its own request, a shorter one.
    const short = 'User not found';
    standIn.once(`POST ${FRONTEND_LOGIN}`, json({ error: short, redirect_url: address }));
    const outcome =
      method === 'frontendOnly' ? { message: short, status: 200 } : { message: reason };
    expect(await login(page, method, logins[method](standIn))).toEqual({
      rejected: { name: 'ElementsError', code: 'USER_NOT_FOUND', ...outcome },
    });
    expect(await page.evaluate(() => permit.elements.isConnected)).toBe(false);
  });
}

test('a login page that never answers ends the login, and the one that waits for it runs', async ({
  page,
  standIn,
}) => {
  standIn.once(`GET ${LOGIN_PAGE}`, 'never');
  const attempt = login(page, 'cookie', logins.cookie());
  const next = login(page, 'cookie', logins.cookie());
  await received(standIn, `GET ${LOGIN_PAGE}`);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(failure('TIMEOUT', 'no answer within 10 seconds'));
  expect(await next).toEqual({ value: true });
  await expect(page.locator('iframe')).toHaveCount(0);
});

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
  expect(await attempt).toEqual(
    failure('INVALID_RESPONSE', 'the login link was used or has expired'),
  );
});

for (const [name, change] of [
  ['the frame', () => document.querySelector('iframe')?.remove()],
  ['its body', () => document.body.replaceWith(document.createElement('body'))],
] as const) {
  test(`a page that removes ${name} ends the login at once`, async ({ page, standIn }) => {
    standIn.once(`GET ${APP}/login`, 'never');
    const attempt = login(page, 'cookie', logins.cookie());
    await received(standIn, `GET ${APP}/login`);
    await page.evaluate(change);
    expect(await attempt).toEqual(
      failure('UNSUPPORTED_ENVIRONMENT', 'The page removed the login frame'),
    );
    expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  });
}

test('a login frame that the page moves loads again and logs in', async ({ page, standIn }) => {
  standIn.once(`GET ${APP}/login`, 'never');
  const attempt = login(page, 'cookie', logins.cookie());
  await received(standIn, `GET ${APP}/login`);
  await page.evaluate(() => {
    const box = document.createElement('div');
    document.body.append(box);
    box.append(document.querySelector('iframe') as Node);
  });
  expect(await attempt).toEqual({ value: true });
  expect(standIn.requests).toEqual([`GET ${APP}/login`, `GET ${APP}/login`, `GET ${LOGIN_PAGE}`]);
});

test('the tenant joins the query of loginUrl, and the rest stays as it is', async ({
  page,
  standIn,
}) => {
  const options = { ...logins.cookie(), loginUrl: '/login?next=a%20b~*&embed#top' };
  expect(await login(page, 'cookie', options)).toEqual({ value: true });
  expect(standIn.received[0]?.url.search).toBe('?next=a%20b~*&embed&tenant=east');
});

test('login opens no address from an answer that is not of Permit', async ({ page, standIn }) => {
  const addresses = [
    // oxlint-disable-next-line no-script-url -- The SDK has to refuse it.
    'javascript:void 0',
    'data:text/html,',
    'about:blank',
    'https://',
    '/login?tenant=east',
    `${FOREIGN}/login`,
  ];
  for (const address of addresses) {
    standIn.once(`POST ${APP}/login`, json({ url: address }));
    expect(await login(page, 'bearer', logins.bearer(standIn))).toEqual(
      failure('INVALID_RESPONSE', 'is not the redirect_url of loginAs', 200),
    );
  }
  await expect(page.locator('iframe')).toHaveCount(0);
  // A request that is still on its way arrives before this login ends.
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toEqual([
    ...addresses.map(() => `POST ${APP}/login`),
    `GET ${APP}/login`,
    `GET ${LOGIN_PAGE}`,
  ]);
});

test('a login route may redirect the request, and Permit may not', async ({ page, standIn }) => {
  standIn.once(`POST ${APP}/login/`, moved('/login'));
  const options = { ...logins.bearer(standIn), loginUrl: '/login/' };
  expect(await login(page, 'bearer', options)).toEqual({ value: true });

  standIn.once(`POST ${FRONTEND_LOGIN}`, moved(`${APP}/login`));
  expect(await login(page, 'frontendOnly', logins.frontendOnly(standIn))).toEqual(
    failure('REQUEST_FAILED', 'The request got no answer'),
  );
  expect(standIn.requests).toEqual([
    `POST ${APP}/login/`,
    `POST ${APP}/login`,
    `GET ${LOGIN_PAGE}`,
    `POST ${FRONTEND_LOGIN}`,
  ]);
});

test("permitApiUrl can be a path of the page's origin that leads to Permit's cloud", async ({
  page,
  standIn,
}) => {
  const cloud = `https://${ENV_ID}.embed.api.permit.io`;
  // Playwright answers this address itself, so nothing leaves the machine.
  await page.route(`${cloud}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: "<script>parent.postMessage({ success: true }, '*')</script>",
    }),
  );
  // Unlike loginUrl, the path does not follow the page's <base>.
  await setBase(page, FOREIGN);
  const route = `POST ${APP}/permit/v2/auth/${ENV_ID}/elements_fe_login_as`;
  standIn.once(route, json({ redirect_url: `${cloud}/v2/auth/login_elements?token=1` }));
  const { embedUrl: _, ...options } = logins.frontendOnly(standIn);
  expect(await login(page, 'frontendOnly', { ...options, permitApiUrl: '/permit' })).toEqual({
    value: true,
  });
  expect(standIn.requests).toEqual([route]);
});
