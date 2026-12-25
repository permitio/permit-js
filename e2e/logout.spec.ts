import { expect } from '@playwright/test';

import { approve, call, login, logins, mount, received, test } from '#e2e/fixtures';
import {
  APP,
  HEALTHY,
  json,
  LOGIN_PAGE,
  LOGOUT,
  OTHER_SESSION,
  postingPage,
  redirect,
  type Reply,
} from '#e2e/stand-in';

const confirmation = { message_type: 'logged_out' };
const cookieLogin = [`GET ${APP}/login`, `GET ${LOGIN_PAGE}`];

test.beforeEach(({ page }) => page.goto(APP));

test("logout is true at Permit's confirmation, and there is nothing to end after it", async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  await mount(page);
  // The page's clock stands still, so no time limit ends this.
  expect(await call(page, 'logout')).toEqual({ value: true });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(() => permit.elements.isConnected)).toBe(false);
  expect(standIn.requests).toEqual([...cookieLogin, `GET ${LOGOUT}`]);
  const request = standIn.received.at(-1);
  expect(request?.url.search).toBe('?notify=1');
  expect(request?.headers).not.toHaveProperty('referer');

  expect(await call(page, 'logout')).toEqual({ value: false });
  await expect(mount(page)).rejects.toThrow('nobody is logged in on this page');
  expect(standIn.requests).toHaveLength(3);
});

test('a Permit without that page gives an empty answer, and logout is true as well', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  standIn.hasLogoutPage = false;
  // The page's clock stands still here too.
  expect(await call(page, 'logout')).toEqual({ value: true });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(standIn.requests).toEqual([...cookieLogin, `GET ${LOGOUT}`, `GET ${HEALTHY}`]);
  expect(standIn.received.at(-1)?.headers).not.toHaveProperty('referer');
});

test('a failed connection is no empty answer', async ({ page, standIn, browserName }) => {
  await login(page, 'cookie', logins.cookie());
  for (const address of [LOGOUT, HEALTHY]) standIn.on(`GET ${address}`, () => 'drop');
  const result = call(page, 'logout');
  // Chromium shows a page of its own instead. The others leave the frame as it was.
  await received(standIn, `GET ${browserName === 'chromium' ? LOGOUT : HEALTHY}`);
  await page.clock.fastForward(10_000);
  expect(await result).toEqual({ value: false });
});

test('without an answer logout is false after 10 seconds, and can run again', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  standIn.once(`GET ${LOGOUT}`, 'never');
  const result = call(page, 'logout');
  await received(standIn, `GET ${LOGOUT}`);
  await page.clock.fastForward(9999);
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.clock.fastForward(1);
  expect(await result).toEqual({ value: false });
  await expect(page.locator('iframe')).toHaveCount(0);

  expect(await call(page, 'logout')).toEqual({ value: true });
});

test('an error page confirms nothing: logout is false 1 second after it loaded', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  const loads = await page.evaluateHandle(() => {
    const types: string[] = [];
    document.addEventListener('load', ({ type }) => types.push(type), true);
    return types;
  });
  standIn.once(`GET ${LOGOUT}`, json({}, 503));
  const result = call(page, 'logout');
  // The first one is the blank page that the SDK's frame starts with.
  await expect.poll(() => loads.jsonValue()).toHaveLength(2);
  await page.clock.fastForward(999);
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.clock.fastForward(1);
  expect(await result).toEqual({ value: false });
});

test('logout as a click handler refuses the event, and can then end the session', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  const clicked = await page.evaluate(() => {
    const button = document.createElement('button');
    const result = new Promise((resolve) => {
      button.addEventListener('click', (event) => {
        const signOut = permit.elements.logout as (argument: unknown) => Promise<boolean>;
        resolve(signOut(event).catch((error: Error) => error.message));
      });
    });
    button.click();
    return result;
  });
  expect(clicked).toBe('isTrusted is not an option of logout().');
  expect(standIn.requests).toEqual(cookieLogin);
  expect(await call(page, 'logout')).toEqual({ value: true });
});

test('a login that is called during a logout waits for it', async ({ page, standIn }) => {
  await login(page, 'cookie', logins.cookie());
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${LOGOUT}`, promise);
  const signedOut = call(page, 'logout');
  const next = login(page, 'cookie', logins.cookie());
  await received(standIn, `GET ${LOGOUT}`);
  // approve() doesn't wait. A login that did not wait either would be here before it.
  expect(await approve(page, standIn)).toEqual({ value: expect.anything() });
  expect(standIn.requests.filter((route) => route === cookieLogin[0])).toHaveLength(1);

  resolve(postingPage(confirmation));
  expect(await signedOut).toEqual({ value: true });
  expect(await next).toEqual({ value: true });
});

for (const [name, method] of [
  ['in another environment', 'cookie'],
  ['of a private browser', 'supportsPrivateBrowser'],
] as const) {
  test(`a login ${name} ends the session before it, and the next login waits for that`, async ({
    page,
    standIn,
  }) => {
    await login(page, 'cookie', logins.cookie());
    const { promise, resolve } = Promise.withResolvers<Reply>();
    standIn.once(`GET ${LOGOUT}`, promise);
    if (method === 'cookie') {
      const address = standIn.loginAddress('bob', 'west', OTHER_SESSION);
      standIn.once(`GET ${APP}/login`, redirect(address));
    }
    expect(await login(page, method, logins[method](standIn))).toEqual({ value: true });
    await received(standIn, `GET ${LOGOUT}`);

    const count = standIn.requests.length;
    const third = login(page, 'cookie', logins.cookie());
    expect(await approve(page, standIn)).toEqual({ value: expect.anything() });
    expect(standIn.requests).toHaveLength(count + 1);
    resolve(postingPage(confirmation));
    expect(await third).toEqual({ value: true });
  });
}
