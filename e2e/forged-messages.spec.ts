import { expect, type Page } from '@playwright/test';

import { addFrame, login, logins, received, test } from '#e2e/fixtures';
import {
  APP,
  EMBED,
  FOREIGN,
  postingPage,
  redirect,
  refusalPage,
  type Reply,
  SESSION,
} from '#e2e/stand-in';

declare global {
  /** The origins of the messages the page has got. */
  var heard: string[];
}

const success = { message_type: 'loaded', success: true, me: { actor: { key: 'mallory' } } };
const refusal = { success: false, error: 'forged' };

test.beforeEach(async ({ page }) => {
  await page.goto(APP);
  // The page's own listener is older than the SDK's, so what it has heard the SDK has heard too.
  await page.evaluate(() => {
    globalThis.heard = [];
    globalThis.addEventListener('message', ({ origin }) => globalThis.heard.push(origin));
  });
});

async function heard(page: Page, origins: string[]): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => globalThis.heard.toSorted()))
    .toEqual(origins.toSorted());
}

test('only the login frame can answer a login', async ({ page, standIn }) => {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${APP}/login`, promise);
  const attempt = login(page, 'cookie', { ...logins.cookie(), trustedOrigins: [EMBED] });
  await received(standIn, `GET ${APP}/login`);

  // Other frames post, one of them from the origin that the real answer comes from.
  for (const origin of [SESSION, EMBED, FOREIGN]) {
    standIn.on(`GET ${origin}/post`, () => postingPage(success));
    await addFrame(page, `${origin}/post`);
  }
  await page.evaluate((message) => globalThis.postMessage(message, origin), success);
  await heard(page, [SESSION, EMBED, FOREIGN, APP]);

  // The login still waits: it ends with what its own frame says.
  resolve(redirect(refusalPage('Tenant not found')));
  expect(await attempt).toEqual({ rejected: 'Tenant not found' });
});

for (const [name, origin, message, trustedOrigins] of [
  ['a success from a foreign origin', FOREIGN, success, []],
  ['a refusal from a foreign origin', FOREIGN, refusal, []],
  ['a success from an origin trusted for refusals', EMBED, success, [EMBED]],
] as const) {
  test(`${name} is not an answer, even in the login frame`, async ({ page, standIn }) => {
    standIn.once(`GET ${APP}/login`, redirect(`${origin}/post`));
    standIn.once(`GET ${origin}/post`, postingPage(message));
    const attempt = login(page, 'cookie', { ...logins.cookie(), trustedOrigins });
    await heard(page, [origin]);
    await page.clock.fastForward(10_000);
    expect(await attempt).toEqual({
      rejected: { name: 'Error', message: expect.not.stringContaining('forged') },
    });
  });
}
