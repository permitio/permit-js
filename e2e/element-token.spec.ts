import { expect, type Locator, type Page } from '@playwright/test';

import { addFrame, call, failure, login, logins, mount, received, test } from '#e2e/fixtures';
import {
  APP,
  countingPage,
  elementPage,
  EMBED,
  ENV_ID,
  FOREIGN,
  json,
  redirect,
  type Reply,
  SESSION,
  type StandIn,
} from '#e2e/stand-in';

// After a supportsPrivateBrowser login, mount() gives the session to the element as a token, in a
// message.
const LOGIN = `POST ${APP}/element-token`;
const PEOPLE = `${EMBED}/people?envId=${ENV_ID}&elementsToken=true`;
const MINUTE = 60_000;

test.beforeEach(({ page }) => page.goto(APP));

async function logIn(page: Page, standIn: StandIn, user = 'alice', tenant = 'east'): Promise<void> {
  const token = standIn.credential(user, 'bearer token');
  const options = { ...logins.supportsPrivateBrowser(standIn), token, tenant };
  expect(await login(page, 'supportsPrivateBrowser', options)).toEqual({ value: true });
}

/** Checks that `element` got one token, and that it is the one of `session`. */
async function hasOnly(element: Locator, session: string): Promise<void> {
  await expect(element).toHaveText(session);
  await expect(element).toHaveAttribute('data-tokens', '1');
}

/** Holds back the page of the element `slow` until the result is called with it. */
function holdBack(standIn: StandIn): (reply: Reply) => void {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${EMBED}/slow`, promise);
  return resolve;
}

test('every element gets the token of the one login, also minutes later', async ({
  page,
  standIn,
  printed,
}) => {
  await logIn(page, standIn);
  expect(await page.evaluate(() => permit.elements.isConnected)).toBe(true);
  await hasOnly(await mount(page), 'alice in east');
  await expect(page.locator('iframe')).toHaveAttribute('src', PEOPLE);
  await page.clock.runFor(5 * MINUTE);
  await hasOnly(await mount(page, { element: 'audit' }), 'alice in east');
  expect(standIn.requests).toEqual([LOGIN]);
  expect(printed).toEqual([]);
});

test('no other frame gets the token, not even one with the address of the element', async ({
  page,
  standIn,
}) => {
  await logIn(page, standIn);
  const same = await addFrame(page, PEOPLE);
  await expect(same).toHaveText('waiting for a token');
  const others = await Promise.all(
    [EMBED, SESSION, FOREIGN].map((origin) => {
      standIn.on(`GET ${origin}/count`, countingPage);
      return addFrame(page, `${origin}/count`);
    }),
  );
  for (const other of others) await expect(other).toHaveText('0');

  await hasOnly(await mount(page), 'alice in east');
  await page.clock.runFor(MINUTE);
  await expect(same).toHaveText('waiting for a token');
  for (const other of others) await expect(other).toHaveText('0');
});

for (const [name, origin] of [
  ['a foreign site', FOREIGN],
  ['another host of Permit', SESSION],
] as const) {
  test(`the token is posted to the origin of the element, not to ${name} in its frame`, async ({
    page,
    standIn,
    printed,
  }) => {
    standIn.on(`GET ${origin}/count`, countingPage);
    standIn.on(`GET ${EMBED}/moved`, () => redirect(`${origin}/count`));
    await logIn(page, standIn);
    const element = await mount(page, { element: 'moved' });
    await expect(element).toHaveText('0');
    await page.clock.runFor(MINUTE);
    await expect(element).toHaveText('0');
    // The SDK did post it, each time for the origin that the frame has left.
    expect(printed).toContainEqual(expect.stringMatching(/^error: .*did not confirm/u));

    // The same frame gets the token as soon as it is back at the element.
    await page.locator('iframe').evaluate((frame, src) => Object.assign(frame, { src }), PEOPLE);
    await hasOnly(element, 'alice in east');
  });
}

test('an element that loads slowly gets its token', async ({ page, standIn }) => {
  const release = holdBack(standIn);
  await logIn(page, standIn);
  const element = await mount(page, { element: 'slow' });
  await received(standIn, `GET ${EMBED}/slow`);
  await page.clock.runFor(MINUTE);
  release(elementPage());
  await hasOnly(element, 'alice in east');
});

test('an element gets its token when its container joins the page', async ({ page, standIn }) => {
  await logIn(page, standIn);
  const container = await page.evaluateHandle((envId) => {
    const box = document.createElement('div');
    permit.elements.mount(box, { element: 'people', envId });
    return box;
  }, ENV_ID);
  await page.clock.runFor(MINUTE);
  await container.evaluate((box) => document.body.append(box));
  await hasOnly(page.frameLocator('iframe').locator('body'), 'alice in east');
});

test('an element that does not confirm its token gets it for 30 seconds', async ({
  page,
  standIn,
  printed,
}) => {
  standIn.on(`GET ${EMBED}/silent`, countingPage);
  await logIn(page, standIn);
  const element = await mount(page, { element: 'silent' });
  await expect(element).toHaveText('1');
  await page.clock.runFor(29_600);
  await expect(element).toHaveText('75');
  expect(printed).toEqual([]);
  await page.clock.runFor(MINUTE);
  await expect(element).toHaveText('75');
  expect(printed).toEqual([expect.stringMatching(/^error: .*did not confirm/u)]);
});

for (const [name, change] of [
  [
    'reloads',
    (frame: HTMLIFrameElement) => {
      frame.setAttribute('src', frame.src);
    },
  ],
  [
    'moves in the page',
    (frame: HTMLIFrameElement) => {
      const box = document.createElement('div');
      frame.after(box);
      box.append(frame);
    },
  ],
] as const) {
  test(`an element that ${name} gets the token again`, async ({ page, standIn }) => {
    await logIn(page, standIn);
    const element = await mount(page);
    await hasOnly(element, 'alice in east');
    // Its new page has no mark, and counts its tokens from zero.
    await element.evaluate((body) => Object.assign(body.dataset, { old: '' }));
    await page.locator('iframe').evaluate(change);
    await expect(element).not.toHaveAttribute('data-old');
    await hasOnly(element, 'alice in east');
  });
}

test('an unmounted element gets nothing more, even when the page adds it again', async ({
  page,
  standIn,
}) => {
  standIn.on(`GET ${EMBED}/silent`, countingPage);
  await logIn(page, standIn);
  const mounted = await page.evaluateHandle(
    (envId) => permit.elements.mount(document.body, { element: 'silent', envId }),
    ENV_ID,
  );
  const element = page.frameLocator('iframe').locator('body');
  await expect(element).toHaveText('1');

  await mounted.evaluate(({ unmount }) => unmount());
  await expect(page.locator('iframe')).toHaveCount(0);
  await mounted.evaluate(({ iframe }) => document.body.append(iframe));
  await expect(element).toHaveText('0');
  await page.clock.runFor(MINUTE);
  await expect(element).toHaveText('0');
});

for (const state of ['has its token', 'still waits for its token', 'is still loading'] as const) {
  for (const between of ['right after the first', 'after a logout'] as const) {
    test(`an element that ${state} is gone at the next login, ${between}`, async ({
      page,
      standIn,
    }) => {
      const release = holdBack(standIn);
      await logIn(page, standIn);
      const first = await mount(page, { element: 'slow' });
      await received(standIn, `GET ${EMBED}/slow`);
      if (state === 'has its token') {
        release(elementPage());
        await hasOnly(first, 'alice in east');
      } else if (state === 'still waits for its token') {
        release(countingPage());
        await expect(first).toHaveText('1');
      }

      if (between === 'after a logout') {
        expect(await call(page, 'logout')).toEqual({ value: false });
      }
      await logIn(page, standIn, 'bob', 'west');
      await expect(page.locator('iframe')).toHaveCount(0);
      release(elementPage());
      standIn.on(`GET ${EMBED}/slow`, elementPage);
      const second = await mount(page, { element: 'slow' });
      await page.clock.runFor(MINUTE);
      await hasOnly(second, 'bob in west');
    });
  }
}

test('after a logout or a refused login there is no element, and none can be mounted', async ({
  page,
  standIn,
}) => {
  await logIn(page, standIn);
  await hasOnly(await mount(page), 'alice in east');
  expect(await call(page, 'logout')).toEqual({ value: false });
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(mount(page)).rejects.toThrow('nobody is logged in on this page');

  await logIn(page, standIn);
  await hasOnly(await mount(page), 'alice in east');
  standIn.once(LOGIN, json({}, 403));
  const options = logins.supportsPrivateBrowser(standIn);
  expect(await login(page, 'supportsPrivateBrowser', options)).toEqual(
    failure('LOGIN_REFUSED', 'status 403', 403),
  );
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(mount(page)).rejects.toThrow('nobody is logged in on this page');
  expect(standIn.requests).toEqual([LOGIN, LOGIN, LOGIN]);
});

test('an element that is mounted before the login is gone after it', async ({ page, standIn }) => {
  // Before any login in this page, an element looks for the cookie of an earlier one.
  await expect(await mount(page, { embedUrl: EMBED })).toHaveText('no session');
  await logIn(page, standIn);
  await expect(page.locator('iframe')).toHaveCount(0);
  await hasOnly(await mount(page), 'alice in east');
});
