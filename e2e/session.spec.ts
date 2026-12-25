import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import manifest from '#package.json' with { type: 'json' };
import {
  addFrame,
  bundle,
  call,
  login,
  logins,
  mount,
  received,
  test,
  webkitWithoutPartitions,
} from '#e2e/fixtures';
import {
  API,
  APP,
  COOKIE_REMOVAL,
  elementPage,
  EMBED,
  ENV_ID,
  LOGIN_PAGE,
  LOGOUT,
  OTHER_ENV_ID,
  OTHER_SESSION,
  redirect,
  type Reply,
} from '#e2e/stand-in';

// The session is a cookie of Permit's site inside a page of the customer's site.
test.skip(
  ({ browserName }) => browserName === 'webkit' && webkitWithoutPartitions,
  'This WebKit build keeps no cookie from a frame of another site.',
);

declare global {
  /** The function that the README has for frameworks. */
  var showPermissions: (container: HTMLElement, tenant: string) => () => void;
}

test.beforeEach(({ page }) => page.goto(APP));

test('the function in the README shows the element until its clean-up', async ({
  page,
  standIn,
}, testInfo) => {
  const root = join(import.meta.dirname, '..');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const sample = /^\/\/ show-permissions\.ts\n.*?(?=^```$)/msu.exec(readme)?.[0];
  const file = testInfo.outputPath('show-permissions.ts');
  writeFileSync(file, `${sample}\nObject.assign(globalThis, { showPermissions });`);
  // The sample uses Permit's cloud, so the stand-in is the cloud in this bundle. With a version of
  // its own it doesn't get the instance that the page has already.
  const content = (await bundle(file, root))
    .replaceAll('permit.io', 'permit.test')
    .replaceAll(manifest.version, '1.99.0')
    .replace('0f0e0d0c-0b0a-4908-8706-050403020100', ENV_ID);
  await page.addScriptTag({ content, type: 'module' });
  await page.waitForFunction(() => 'showPermissions' in globalThis);
  standIn.on(`GET ${APP}/api/permit/login`, ({ url }) =>
    redirect(standIn.loginAddress('alice', url.searchParams.get('tenant') ?? '')),
  );
  standIn.on(`GET ${EMBED}/user-management`, elementPage);

  const cleanUp = await page.evaluateHandle(() => {
    const container = document.createElement('div');
    container.style.height = '600px';
    document.body.append(container);
    // The tenant changes while the first login still runs.
    showPermissions(container, 'east')();
    return showPermissions(container, 'west');
  });
  const iframe = page.locator('iframe');
  await expect(iframe.contentFrame().locator('body')).toHaveText('alice in west');
  expect(await iframe.boundingBox()).toEqual(await page.locator('div').boundingBox());

  await cleanUp.evaluate((run) => run());
  await expect(iframe).toHaveCount(0);
  // The clean-up comes while the login runs, and the hidden iframe of the login is there.
  await page.evaluate(() => {
    showPermissions(document.querySelector('div') as HTMLElement, 'east')();
  });
  await expect(iframe).toHaveCount(0);
  expect(standIn.requests.filter((route) => route === `GET ${LOGIN_PAGE}`)).toHaveLength(3);
});

for (const method of ['cookie', 'bearer', 'header', 'frontendOnly'] as const) {
  test(`after a ${method} login an element shows the user and tenant`, async ({
    page,
    standIn,
  }) => {
    expect(await login(page, method, logins[method](standIn))).toEqual({ value: true });
    await expect(await mount(page)).toHaveText('alice in east');
  });
}

for (const [answer, hasLogoutPage] of [
  ['a page that says so', true],
  ['an empty answer', false],
] as const) {
  test(`the page's own iframe shows the user until a logout with ${answer}`, async ({
    page,
    standIn,
  }) => {
    standIn.hasLogoutPage = hasLogoutPage;
    await login(page, 'cookie', logins.cookie());
    const options = { element: 'audit', envId: ENV_ID };
    const url = await page.evaluate((given) => permit.elements.elementUrl(given), options);
    expect(url).toBe(`${EMBED}/audit?envId=${ENV_ID}`);
    await expect(await addFrame(page, url)).toHaveText('alice in east');
    expect(await call(page, 'logout')).toEqual({ value: true });
    await expect(await addFrame(page, url)).toHaveText('no session');
  });
}

test('a login as another user needs no logout, and takes the elements away', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  await expect(await mount(page)).toHaveText('alice in east');

  const token = standIn.credential('bob', 'bearer token');
  const next = login(page, 'bearer', { ...logins.cookie(), token, tenant: 'west' });
  // The element is gone at the call, before the login has an answer.
  expect(await page.evaluate(() => document.querySelectorAll('[title]').length)).toBe(0);
  expect(await next).toEqual({ value: true });
  expect(standIn.requests).not.toContain(`GET ${LOGOUT}`);
  await expect(await mount(page)).toHaveText('bob in west');
});

test('after a reload an element shows the session, and logout with the envId ends it', async ({
  page,
}) => {
  await login(page, 'cookie', logins.cookie());
  await page.reload();
  expect(await page.evaluate(() => permit.elements.isConnected)).toBe(false);
  await expect(await mount(page, { embedUrl: EMBED })).toHaveText('alice in east');

  const options = { envId: ENV_ID, permitApiUrl: API };
  expect(await call(page, 'logout', options)).toEqual({ value: true });
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.reload();
  await expect(await mount(page, { embedUrl: EMBED })).toHaveText('no session');
});

test('a login in another environment ends the session in the first one', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  const element = await addFrame(page, `${EMBED}/people?envId=${ENV_ID}`);
  await expect(element).toHaveText('alice in east');

  standIn.once(`GET ${APP}/login`, redirect(standIn.loginAddress('bob', 'west', OTHER_SESSION)));
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  await expect(mount(page)).rejects.toThrow('not the environment that the user is logged in to');
  await expect(await mount(page, { envId: OTHER_ENV_ID })).toHaveText('bob in west');

  await received(standIn, `GET ${LOGOUT}`);
  await expect(page.locator('iframe')).toHaveCount(2);
  await expect(await addFrame(page, `${EMBED}/people?envId=${ENV_ID}`)).toHaveText('no session');
});

test('a logout answer that comes too late leaves the next session alone', async ({
  page,
  standIn,
}) => {
  await login(page, 'cookie', logins.cookie());
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${LOGOUT}`, promise);
  const signedOut = call(page, 'logout');
  await received(standIn, `GET ${LOGOUT}`);
  await page.clock.fastForward(10_000);
  expect(await signedOut).toEqual({ value: false });

  const token = standIn.credential('bob', 'bearer token');
  const options = { ...logins.cookie(), token, tenant: 'west' };
  expect(await login(page, 'bearer', options)).toEqual({ value: true });
  resolve({ status: 204, headers: COOKIE_REMOVAL });
  // Long enough for an answer that the browser would still take.
  await page.evaluate(() => fetch('/'));
  await expect(await mount(page)).toHaveText('bob in west');
});
