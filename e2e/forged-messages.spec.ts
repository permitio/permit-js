import { expect, type Page } from '@playwright/test';

import { addFrame, call, failure, login, logins, received, test } from '#e2e/fixtures';
import {
  APP,
  EMBED,
  FOREIGN,
  FRONTEND_LOGIN,
  html,
  json,
  LOGIN_PAGE,
  LOGOUT,
  OTHER_SESSION,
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
/** The outcome of a login whose frame said nothing that counts. */
const noAnswer = {
  rejected: expect.objectContaining({
    message: expect.stringMatching(/^The login page gave no answer/u),
  }),
};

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
  const attempt = login(page, 'cookie', logins.cookie());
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
  expect(await attempt).toEqual(failure('TENANT_NOT_FOUND', 'Tenant not found'));
});

for (const [name, origin, message] of [
  ['a success from a foreign origin', FOREIGN, success],
  ['a refusal from a foreign origin', FOREIGN, refusal],
  ['a success from the origin of the elements', EMBED, success],
] as const) {
  test(`${name} is not an answer, even in the login frame`, async ({ page, standIn }) => {
    standIn.once(`GET ${APP}/login`, redirect(`${origin}/post`));
    standIn.once(`GET ${origin}/post`, postingPage(message));
    const attempt = login(page, 'cookie', logins.cookie());
    await heard(page, [origin]);
    await page.clock.fastForward(10_000);
    expect(await attempt).toEqual(noAnswer);
    expect(await page.evaluate(() => permit.elements.isConnected)).toBe(false);
  });
}

test('a login page that has moved on to a foreign page can no longer answer', async ({
  page,
  standIn,
}) => {
  // Permit's page says nothing here, and then the frame is somewhere else.
  standIn.once(`GET ${LOGIN_PAGE}`, html(`<script>location = '${FOREIGN}/post'</script>`));
  standIn.once(`GET ${FOREIGN}/post`, postingPage(success));
  const attempt = login(page, 'cookie', logins.cookie());
  await heard(page, [FOREIGN]);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(noAnswer);
});

test('a frontendOnly login takes no success from another environment', async ({
  page,
  standIn,
}) => {
  standIn.once(`GET ${LOGIN_PAGE}`, redirect(standIn.loginAddress('alice', 'east', OTHER_SESSION)));
  const attempt = login(page, 'frontendOnly', logins.frontendOnly(standIn));
  await heard(page, [OTHER_SESSION]);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(noAnswer);

  const redirectUrl = standIn.loginAddress('alice', 'east', OTHER_SESSION);
  standIn.once(`POST ${FRONTEND_LOGIN}`, json({ error: null, redirect_url: redirectUrl }));
  expect(await login(page, 'frontendOnly', logins.frontendOnly(standIn))).toEqual(
    failure('INVALID_RESPONSE', 'is not the redirect_url of loginAs', 200),
  );
});

test('only the logout frame can confirm a logout, and only from its origin', async ({
  page,
  standIn,
}) => {
  const loggedOut = { message_type: 'logged_out' };
  expect(await login(page, 'cookie', logins.cookie())).toEqual({ value: true });
  await page.evaluate(() => globalThis.heard.splice(0));
  // The logout frame leads to a foreign page.
  standIn.once(`GET ${LOGOUT}`, redirect(`${FOREIGN}/post`));
  // Both pages post to each frame of the customer's page, the SDK's own included, and then to it.
  const post = `postMessage(${JSON.stringify(loggedOut)}, '*')`;
  const script = `for (let at = 0; at < top.length; at += 1) top[at].${post};\ntop.${post};`;
  for (const origin of [FOREIGN, SESSION]) {
    standIn.on(`GET ${origin}/post`, () => html(`<script>${script}</script>`));
  }
  const signedOut = call(page, 'logout');
  await addFrame(page, `${SESSION}/post`);
  await heard(page, [FOREIGN, SESSION]);
  await page.clock.fastForward(10_000);
  expect(await signedOut).toEqual({ value: false });
});
