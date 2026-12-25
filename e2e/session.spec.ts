import { expect } from '@playwright/test';

import { login, logins, logout, openElement, test, webkitWithoutPartitions } from '#e2e/fixtures';
import { APP } from '#e2e/stand-in';

// The session is a cookie of Permit's site inside a page of the customer's site.
test.skip(
  ({ browserName }) => browserName === 'webkit' && webkitWithoutPartitions,
  'This WebKit build keeps no cookie from a frame of another site.',
);

test.beforeEach(({ page }) => page.goto(APP));

for (const method of ['cookie', 'bearer', 'header', 'frontendOnly'] as const) {
  test(`after a ${method} login an element shows the user and tenant`, async ({
    page,
    standIn,
  }) => {
    expect(await login(page, method, logins[method](standIn))).toEqual({ value: true });
    await expect(await openElement(page)).toHaveText('alice in east');
  });
}

test('logout ends the session, and the next login can be for another user and tenant', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  expect(await logout(page, standIn)).toEqual({ value: true });
  await expect(await openElement(page)).toHaveText('no session');

  const token = standIn.credential('bob', 'bearer token');
  const options = { ...logins.cookie(), token, tenant: 'west' };
  expect(await login(page, 'bearer', options)).toEqual({ value: true });
  await expect(await openElement(page)).toHaveText('bob in west');
});
