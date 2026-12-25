import { expect } from '@playwright/test';

import {
  addFrame,
  approve,
  expectNothingSent,
  login,
  logins,
  openElement,
  test,
} from '#e2e/fixtures';
import { API, APP, EMBED, FOREIGN, LOGIN_PAGE, SESSION } from '#e2e/stand-in';

// The login routes are on the page's own origin.
const strictPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  `connect-src 'self' ${API} ${SESSION}`,
  `frame-src 'self' ${SESSION} ${EMBED}`,
].join('; ');

for (const load of ['import', 'require'] as const) {
  test(`an app that gets the SDK with ${load} can log in`, async ({ page }) => {
    await page.goto(`${APP}/?load=${load}`);
    expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
    expect(await page.evaluate(() => LoginMethod)).toEqual({
      bearer: 'bearer',
      header: 'header',
      cookie: 'cookie',
      frontendOnly: 'frontendOnly',
      supportsPrivateBrowser: 'supportsPrivateBrowser',
    });
    expect(await page.evaluate(() => new ApproveError(403).status)).toBe(403);
  });
}

for (const method of ['cookie', 'bearer', 'header', 'frontendOnly'] as const) {
  test(`a page with a strict Content-Security-Policy can use a ${method} login`, async ({
    page,
    standIn,
  }) => {
    standIn.policy = strictPolicy;
    await page.goto(APP);
    const violations = await page.evaluateHandle(() => {
      const directives: string[] = [];
      document.addEventListener('securitypolicyviolation', ({ effectiveDirective }) =>
        directives.push(effectiveDirective),
      );
      return directives;
    });
    expect(await login(page, method, logins[method](standIn))).toEqual({ value: true });
    expect(await approve(page, standIn)).toEqual({ value: expect.anything() });
    // Which of the two depends on the browser's cookies, see session.spec.ts.
    await expect(await openElement(page)).toHaveText(/^(?:alice in east|no session)$/u);
    expect(await violations.jsonValue()).toEqual([]);

    // The policy is in force: a frame of another site does not load.
    await addFrame(page, `${FOREIGN}/`);
    await expect.poll(() => violations.jsonValue()).toEqual(['frame-src']);
  });
}

test('the default import also has the names of the module', async ({ page }) => {
  await page.goto(APP);
  const names = await page.evaluate(() => ({
    self: permit.default === permit,
    all: Object.getOwnPropertyNames(permit).toSorted(),
    enumerable: Object.keys(permit),
  }));
  expect(names).toEqual({
    self: true,
    all: ['ApproveError', 'LoginMethod', 'default', 'elements', 'proxy'],
    enumerable: ['elements', 'proxy'],
  });
});

test('two copies of one version share the SDK, and its session', async ({ page, standIn }) => {
  await page.goto(`${APP}/?load=import`);
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  const first = await page.evaluateHandle(() => ({ permit, LoginMethod }));
  await page.addScriptTag({ url: '/sdk/require.js', type: 'module' });
  await page.waitForFunction((copy) => copy.LoginMethod !== LoginMethod, first);
  expect(await page.evaluate((copy) => copy.permit === permit, first)).toBe(true);
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toHaveLength(2);
});

test('a copy of another version on the page is not used', async ({ page, standIn }) => {
  await page.addInitScript(() => {
    const elements = { login: async () => 'the other copy' };
    Object.assign(globalThis, { _permit: { elements } });
  });
  await page.goto(APP);
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  expect(standIn.requests).toEqual([`GET ${APP}/login`, `GET ${LOGIN_PAGE}`]);
});

test('an HTML element with the id _permit is not used', async ({ page }) => {
  await page.addInitScript(() => {
    if (globalThis.top !== globalThis.self) return;
    // At this event the page is parsed, and its modules have not run.
    document.addEventListener(
      'readystatechange',
      () => document.body.append(Object.assign(document.createElement('form'), { id: '_permit' })),
      { once: true },
    );
  });
  await page.goto(APP);
  await expect(page.locator('form')).toHaveCount(1);
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
});

test('permit.proxy rejects and sends nothing', async ({ page, standIn }) => {
  await page.goto(APP);
  const message = await page.evaluate(() =>
    permit.proxy
      .getProxy({ proxyId: 'example', token: 'example' })
      .get({ url: 'https://example.test/' })
      .catch((error: Error) => error.message),
  );
  expect(message).toBe('permit.proxy was removed: its service no longer exists.');
  await expectNothingSent(page, standIn);
});
