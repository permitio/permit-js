import { expect } from '@playwright/test';

import {
  call,
  expectNothingSent,
  login,
  logins,
  logout,
  notHttp,
  received,
  test,
} from '#e2e/fixtures';
import { APP, html, LOGOUT } from '#e2e/stand-in';

test.beforeEach(({ page }) => page.goto(APP));

test('logout opens the logout page of the session once', async ({ page, standIn }) => {
  await login(page, 'cookie', logins.cookie());
  expect(await logout(page, standIn)).toEqual({ value: true });
  expect(standIn.requests.filter((route) => route === `GET ${LOGOUT}`)).toHaveLength(1);
});

test('logout without a login sends nothing', async ({ page, standIn }) => {
  expect(await call(page, 'logout')).toEqual({ value: false });
  await expectNothingSent(page, standIn);
});

for (const address of notHttp) {
  test(`logout refuses the address ${address}, and can then end the session`, async ({
    page,
    standIn,
  }) => {
    await login(page, 'cookie', logins.cookie());
    expect(await call(page, 'logout', address)).toEqual({
      rejected: { name: 'Error', message: 'logout: logoutUrl must be an http(s) URL' },
    });
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await logout(page, standIn)).toEqual({ value: true });
    expect(standIn.requests).toContain(`GET ${LOGOUT}`);
  });
}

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
  expect(clicked).toBe('logout: logoutUrl must be an http(s) URL');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await logout(page, standIn)).toEqual({ value: true });
});

test('logout can open a page of the app', async ({ page, standIn }) => {
  standIn.once(`GET ${APP}/logout`, html('Signed out'));
  expect(await call(page, 'logout', '/logout')).toEqual({ value: true });
  expect(standIn.requests).toEqual([`GET ${APP}/logout`]);
});

test('logout keeps its frame for 10 seconds, then removes it', async ({ page, standIn }) => {
  await login(page, 'cookie', logins.cookie());
  const result = call(page, 'logout');
  await received(standIn, `GET ${LOGOUT}`);
  await page.clock.fastForward(9999);
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.clock.fastForward(1);
  expect(await result).toEqual({ value: true });
  await expect(page.locator('iframe')).toHaveCount(0);
});
