import { expect, type Locator, type Page } from '@playwright/test';

import { addFrame, call, login, received, test } from '#e2e/fixtures';
import {
  APP,
  elementPage,
  EMBED,
  ENV_ID,
  FOREIGN,
  html,
  redirect,
  type Reply,
  type StandIn,
} from '#e2e/stand-in';

// A supportsPrivateBrowser login gives the session to an element as a token, in a message.
const LOGIN = `POST ${APP}/element-token`;
const MINUTE = 60_000;
// An element whose page a test can hold back.
const SLOW_ELEMENT = `${EMBED}/slow-element?envId=${ENV_ID}&elementsToken=true`;

test.beforeEach(({ page }) => page.goto(APP));

function elementUrl(name = 'people'): string {
  return `${EMBED}/element?envId=${ENV_ID}&name=${name}&elementsToken=true`;
}

interface Login {
  standIn: StandIn;
  user?: string;
  tenant?: string;
  elementIframeUrl?: string;
}

/** Logs in to the tenant for one element. */
function logIn(page: Page, options: Login): ReturnType<typeof login> {
  const { standIn, user = 'alice', tenant = 'east', elementIframeUrl = elementUrl() } = options;
  const token = standIn.credential(user, 'bearer token');
  return login(page, 'supportsPrivateBrowser', {
    loginUrl: '/element-token',
    tenant,
    token,
    elementIframeUrl,
  });
}

/** Checks that `element` got one token, and that it is the one of `session`. */
async function hasOnly(element: Locator, session: string): Promise<void> {
  await expect(element).toHaveText(session);
  await expect(element).toHaveAttribute('data-tokens', '1');
}

/** Adds an element that is ready to take a token. */
async function openReadyElement(page: Page, url = elementUrl()): Promise<Locator> {
  const element = await addFrame(page, url);
  await expect(element).toHaveText('waiting for a token');
  return element;
}

for (const order of ['together', 'in turn'] as const) {
  test(`two elements get a token each from two logins ${order}`, async ({ page, standIn }) => {
    const [people, audit] = [elementUrl('people'), elementUrl('audit')];
    const elements = [await openReadyElement(page, people), await openReadyElement(page, audit)];
    const logins = [people, audit].map(
      (elementIframeUrl) => () => logIn(page, { standIn, elementIframeUrl }),
    );
    if (order === 'together') {
      expect(await Promise.all(logins.map((start) => start()))).toEqual([
        { value: true },
        { value: true },
      ]);
    } else {
      for (const start of logins) expect(await start()).toEqual({ value: true });
    }
    await page.clock.runFor(1000);
    for (const element of elements) await hasOnly(element, 'alice in east');
  });
}

test('an element that is mounted minutes after the login gets its token', async ({
  page,
  standIn,
  printed,
}) => {
  expect(await logIn(page, { standIn })).toEqual({ value: true });
  await page.clock.runFor(5 * MINUTE);
  const element = await openReadyElement(page);
  await page.clock.runFor(2000);
  await hasOnly(element, 'alice in east');
  // The search said once that it had not found the element yet.
  expect(printed).toEqual([expect.stringMatching(/^warning: .*elementIframeUrl/u)]);
});

test('an element that loads slowly gets its token', async ({ page, standIn }) => {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(`GET ${EMBED}/slow-element`, promise);
  const element = await addFrame(page, SLOW_ELEMENT);
  await received(standIn, `GET ${EMBED}/slow-element`);
  expect(await logIn(page, { standIn, elementIframeUrl: SLOW_ELEMENT })).toEqual({ value: true });
  await page.clock.runFor(25_000);

  resolve(elementPage());
  await expect(element).toHaveText('waiting for a token');
  await page.clock.runFor(400);
  await hasOnly(element, 'alice in east');
});

test('a page of another origin in the iframe of an element gets no token', async ({
  page,
  standIn,
}) => {
  standIn.on(`GET ${EMBED}/moved`, () => redirect(`${FOREIGN}/moved`));
  standIn.on(`GET ${FOREIGN}/moved`, () =>
    html(
      '<p>nothing</p><script>onmessage = ({ data }) => { document.body.append(data.type) }</script>',
    ),
  );
  const elementIframeUrl = `${EMBED}/moved`;
  const frame = await addFrame(page, elementIframeUrl);
  await expect(frame).toHaveText('nothing');
  expect(await logIn(page, { standIn, elementIframeUrl })).toEqual({ value: true });
  await page.clock.runFor(5000);
  await page.evaluate(() => {
    document.querySelector('iframe')?.contentWindow?.postMessage({ type: ', then the end' }, '*');
  });
  await expect(frame).toHaveText('nothing, then the end');
});

test('an element that does not confirm its token gets it for 30 seconds', async ({
  page,
  standIn,
  printed,
}) => {
  standIn.on(`GET ${EMBED}/silent`, () =>
    html(
      "<p>0</p><script>onmessage = () => { document.querySelector('p').textContent++ }</script>",
    ),
  );
  const elementIframeUrl = `${EMBED}/silent`;
  const element = await addFrame(page, elementIframeUrl);
  await expect(element).toHaveText('0');
  expect(await logIn(page, { standIn, elementIframeUrl })).toEqual({ value: true });
  await page.clock.runFor(29_600);
  await expect(element).toHaveText('74');
  expect(printed).toEqual([]);
  await page.clock.runFor(MINUTE);
  await expect(element).toHaveText('75');
  expect(printed).toEqual([expect.stringMatching(/^error: .*did not confirm/u)]);
});

for (const cleanup of ['nothing else', 'a logout'] as const) {
  // An effect of React runs twice in StrictMode, with its cleanup in between.
  test(`an effect that runs twice, with ${cleanup} between, gives the element its token`, async ({
    page,
    standIn,
  }) => {
    const elementIframeUrl = elementUrl();
    const first = logIn(page, { standIn });
    await addFrame(page, elementIframeUrl);
    await page.locator('iframe').evaluate((frame) => frame.remove());
    const signedOut = cleanup === 'a logout' ? call(page, 'logout') : undefined;
    const second = logIn(page, { standIn });
    const element = await openReadyElement(page);
    expect(await Promise.all([first, second])).toEqual([{ value: true }, { value: true }]);
    if (signedOut !== undefined) expect(await signedOut).toEqual({ value: false });
    await page.clock.runFor(2000);
    await hasOnly(element, 'alice in east');
  });
}

for (const [state, gap] of [
  ['is ready', 100],
  ['is still loading', 500],
  ['comes later', 5000],
] as const) {
  for (const between of ['right after the first', 'after a logout'] as const) {
    test(`an element that ${state} gets only the token of the next login, ${between}`, async ({
      page,
      standIn,
    }) => {
      const { promise, resolve } = Promise.withResolvers<Reply>();
      standIn.once(`GET ${EMBED}/slow-element`, promise);
      if (state !== 'is still loading') resolve(elementPage());
      const early = state === 'comes later' ? undefined : await addFrame(page, SLOW_ELEMENT);
      if (state === 'is ready') await expect(early as Locator).toHaveText('waiting for a token');

      const alice = { standIn, elementIframeUrl: SLOW_ELEMENT };
      expect(await logIn(page, alice)).toEqual({ value: true });
      await page.clock.runFor(gap);
      if (between === 'after a logout') {
        expect(await call(page, 'logout')).toEqual({ value: false });
      }
      const bob = { ...alice, user: 'bob', tenant: 'west' };
      expect(await logIn(page, bob)).toEqual({ value: true });
      await page.clock.runFor(3000);

      resolve(elementPage());
      const element = early ?? (await addFrame(page, SLOW_ELEMENT));
      await expect(element).toHaveText(/^(waiting for a token|bob in west)$/u);
      await page.clock.runFor(5000);
      await hasOnly(element, 'bob in west');
    });
  }
}

test('a login for the element replaces the one before while its request still runs', async ({
  page,
  standIn,
}) => {
  const element = await openReadyElement(page);
  expect(await logIn(page, { standIn })).toEqual({ value: true });
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(LOGIN, promise);
  const next = logIn(page, { standIn });
  await expect.poll(() => standIn.requests).toEqual([LOGIN, LOGIN]);
  await page.clock.runFor(5000);
  resolve(standIn.elementTokenAnswer('bob', 'west'));
  expect(await next).toEqual({ value: true });
  await page.clock.runFor(1000);
  await hasOnly(element, 'bob in west');
});

test('a confirmation counts only for a token that was sent before it', async ({
  page,
  standIn,
}) => {
  // This element confirms its first token only when the page asks for it.
  standIn.on(`GET ${EMBED}/late`, () =>
    html(`<p>0</p><script>
      const count = document.querySelector('p');
      onmessage = ({ data, source, origin }) => {
        if (data.type === 'permitToken') count.textContent++;
        if (data !== 'confirm' && count.textContent === '1') return;
        source.postMessage({ type: 'permitTokenReceived' }, origin);
      };
    </script>`),
  );
  const elementIframeUrl = `${EMBED}/late`;
  const element = await addFrame(page, elementIframeUrl);
  await expect(element).toHaveText('0');
  expect(await logIn(page, { standIn, elementIframeUrl })).toEqual({ value: true });
  await page.clock.runFor(400);
  await expect(element).toHaveText('1');

  expect(await logIn(page, { standIn, elementIframeUrl })).toEqual({ value: true });
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener('message', resolve, { once: true });
        document.querySelector('iframe')?.contentWindow?.postMessage('confirm', '*');
      }),
  );
  await page.clock.runFor(400);
  await expect(element).toHaveText('2');
  await page.clock.runFor(MINUTE);
  await expect(element).toHaveText('2');
});

for (const [name, count] of [
  ['the element', 1],
  ['every element', 2],
] as const) {
  test(`logout ends the login of ${name}, and the next login gives a token again`, async ({
    page,
    standIn,
  }) => {
    const urls = ['people', 'audit'].slice(0, count).map((element) => elementUrl(element));
    for (const elementIframeUrl of urls) {
      expect(await logIn(page, { standIn, elementIframeUrl })).toEqual({ value: true });
    }
    expect(await call(page, 'logout')).toEqual({ value: false });
    const elements: Locator[] = [];
    for (const url of urls) elements.push(await openReadyElement(page, url));
    await page.clock.runFor(MINUTE);
    for (const element of elements) await expect(element).toHaveText('waiting for a token');

    const bob = { standIn, user: 'bob', tenant: 'west' };
    for (const elementIframeUrl of urls) {
      expect(await logIn(page, { ...bob, elementIframeUrl })).toEqual({ value: true });
    }
    await page.clock.runFor(1000);
    for (const element of elements) await hasOnly(element, 'bob in west');
  });
}

test('with a logout between them, two logins for different elements are separate', async ({
  page,
  standIn,
}) => {
  const [people, audit] = [elementUrl('people'), elementUrl('audit')];
  expect(await logIn(page, { standIn, elementIframeUrl: people })).toEqual({ value: true });
  expect(await call(page, 'logout')).toEqual({ value: false });
  const bob = { standIn, user: 'bob', tenant: 'west', elementIframeUrl: audit };
  expect(await logIn(page, bob)).toEqual({ value: true });
  const elements = [await openReadyElement(page, people), await openReadyElement(page, audit)];
  await page.clock.runFor(MINUTE);
  await hasOnly(elements[1] as Locator, 'bob in west');

  expect(await logIn(page, { ...bob, elementIframeUrl: people })).toEqual({ value: true });
  await page.clock.runFor(1000);
  for (const element of elements) await hasOnly(element, 'bob in west');
});

test('logout ends a login that still waits for its token', async ({ page, standIn }) => {
  const element = await openReadyElement(page);
  const { promise, resolve } = Promise.withResolvers<Reply>();
  standIn.once(LOGIN, promise);
  const running = logIn(page, { standIn });
  await received(standIn, LOGIN);
  const signedOut = call(page, 'logout');
  // The logout is waiting for the login once a call after it has run in the page.
  await page.evaluate(() => 0);
  resolve(standIn.elementTokenAnswer('alice', 'east'));
  expect(await running).toEqual({ value: true });
  expect(await signedOut).toEqual({ value: false });
  await page.clock.runFor(MINUTE);
  await expect(element).toHaveText('waiting for a token');

  expect(await logIn(page, { standIn, user: 'bob', tenant: 'west' })).toEqual({ value: true });
  await page.clock.runFor(1000);
  await hasOnly(element, 'bob in west');
});

test('logout ends every login that was called before it', async ({ page, standIn }) => {
  const [people, audit] = [elementUrl('people'), elementUrl('audit')];
  const elements = [await openReadyElement(page, people), await openReadyElement(page, audit)];
  const [first, second] = [Promise.withResolvers<Reply>(), Promise.withResolvers<Reply>()];
  // The last answer that is set here is the first one that is given.
  standIn.once(LOGIN, second.promise);
  standIn.once(LOGIN, first.promise);
  const running = logIn(page, { standIn, elementIframeUrl: people });
  const waiting = logIn(page, { standIn, elementIframeUrl: audit });
  const signedOut = call(page, 'logout');
  // Both calls wait for the first login once a call after them has run in the page.
  await page.evaluate(() => 0);

  first.resolve(standIn.elementTokenAnswer('alice', 'east'));
  expect(await running).toEqual({ value: true });
  await page.clock.runFor(5000);
  for (const element of elements) await expect(element).toHaveText('waiting for a token');

  second.resolve(standIn.elementTokenAnswer('alice', 'east'));
  expect(await waiting).toEqual({ value: true });
  expect(await signedOut).toEqual({ value: false });
  await page.clock.runFor(MINUTE);
  for (const element of elements) await expect(element).toHaveText('waiting for a token');

  const bob = { standIn, user: 'bob', tenant: 'west', elementIframeUrl: people };
  expect(await logIn(page, bob)).toEqual({ value: true });
  await page.clock.runFor(1000);
  await hasOnly(elements[0] as Locator, 'bob in west');
});
