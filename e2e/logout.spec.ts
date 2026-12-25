import { expect } from '@playwright/test';

import { call, expectNothingSent, login, logins, logout, received, test } from '#e2e/fixtures';
import { APP, LOGOUT } from '#e2e/stand-in';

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
