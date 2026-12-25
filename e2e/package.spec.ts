import { expect, type Page } from '@playwright/test';

import manifest from '#package.json' with { type: 'json' };
import { addFrame, approve, call, login, logins, mount, test } from '#e2e/fixtures';
import { API, APP, EMBED, ENV_ID, FOREIGN, SESSION } from '#e2e/stand-in';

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
    expect(
      await page.evaluate(() => {
        const error = new ApproveError('APPROVE_REFUSED', '', { status: 403 });
        return [error instanceof ElementsError, error.status];
      }),
    ).toEqual([true, 403]);
  });
}

/** Loads another bundle into the page. From then on `permit` is the SDK in that bundle. */
async function loadBundle(page: Page, content = ''): Promise<void> {
  await page.evaluate(() => Reflect.deleteProperty(globalThis, 'permit'));
  await page.addScriptTag({ content, type: 'module' });
  await page.waitForFunction(() => 'permit' in globalThis);
}

test('two bundles share the login, one with import and one with require', async ({
  page,
  standIn,
  resources,
}) => {
  await page.goto(APP);
  const options = logins.supportsPrivateBrowser(standIn);
  expect(await login(page, 'supportsPrivateBrowser', options)).toEqual({ value: true });
  await loadBundle(page, resources.scripts['require']);
  await expect(await mount(page)).toHaveText('alice in east');
  expect(await call(page, 'logout')).toEqual({ value: false });
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('a bundle with another version of the SDK has a login of its own', async ({
  page,
  standIn,
  resources,
}) => {
  await page.goto(APP);
  const options = logins.supportsPrivateBrowser(standIn);
  expect(await login(page, 'supportsPrivateBrowser', options)).toEqual({ value: true });
  await mount(page);
  await loadBundle(page, resources.scripts['import']?.replaceAll(manifest.version, '1.99.0'));
  expect(await page.evaluate(() => permit.elements.isConnected)).toBe(false);
  expect(await call(page, 'logout')).toEqual({ value: false });
  await expect(page.locator('iframe')).toHaveCount(1);
});

// Firefox gives TIMEOUT where the others give INVALID_RESPONSE.
test('a login names the Content-Security-Policy when one blocks its frame', async ({
  page,
  standIn,
}) => {
  // Blocks the app's own route: a browser writes the blocked address to the console.
  standIn.policy = strictPolicy.replace("frame-src 'self'", 'frame-src');
  await page.goto(APP);
  const violations = await page.evaluateHandle(() => {
    const directives: string[] = [];
    document.addEventListener('securitypolicyviolation', ({ effectiveDirective }) =>
      directives.push(effectiveDirective),
    );
    return directives;
  });
  const attempt = login(page, 'cookie', logins.cookie());
  await expect.poll(() => violations.jsonValue()).toEqual(['frame-src']);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual({
    rejected: {
      name: 'ElementsError',
      code: expect.stringMatching(/^(?:INVALID_RESPONSE|TIMEOUT)$/u),
      message: expect.stringContaining('Content-Security-Policy'),
    },
  });
});

for (const method of [
  'cookie',
  'bearer',
  'header',
  'frontendOnly',
  'supportsPrivateBrowser',
] as const) {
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
    // Without an address, approve(), mount() and logout() use those of the login.
    expect(await approve(page, standIn, { permitApiUrl: undefined })).toEqual({
      value: expect.anything(),
    });
    // Without a token, which of the two depends on the browser's cookies, see session.spec.ts.
    const isToken = method === 'supportsPrivateBrowser';
    await expect(await mount(page)).toHaveText(
      isToken ? 'alice in east' : /^(?:alice in east|no session)$/u,
    );
    for (const hasLogoutPage of [true, false]) {
      standIn.hasLogoutPage = hasLogoutPage;
      // oxlint-disable-next-line no-await-in-loop -- One logout after the other.
      expect(await call(page, 'logout', { envId: ENV_ID })).toEqual({ value: !isToken });
    }
    expect(await violations.jsonValue()).toEqual([]);

    // The policy is in force: a frame of another site does not load.
    await addFrame(page, `${FOREIGN}/`);
    await expect.poll(() => violations.jsonValue()).toEqual(['frame-src']);
  });
}
