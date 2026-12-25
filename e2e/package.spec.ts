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
import { API, APP, EMBED, FOREIGN, SESSION } from '#e2e/stand-in';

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
