import { beforeEach, describe, expect, test, vi } from 'vitest';

import { endSession, logout } from '#src/logout';
import { createPageState, type PageState } from '#src/session';
import type { DeploymentOptions, LogoutOptions } from '#src/types';
import {
  DASHED_ENV_ID,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  frames,
  listenerCount,
  onlyFrame,
  onlyInnerFrame,
  OTHER_ENV_ID,
  OTHER_ENV_ORIGIN,
  pass,
  postToPage,
  settle,
  usePage,
} from '#test/support/page';

const PATH = '/v2/auth/logout?notify=1';
const LOGGED_OUT = { message_type: 'logged_out' };

let page: PageState;

function cookieLogin(origin: string, deployment: DeploymentOptions = {}): Promise<true> {
  page.setDeployment(deployment);
  return page.logIn(async () => ({ kind: 'cookie', origin }));
}

function privateBrowserLogin(): Promise<true> {
  return page.logIn(async () => ({ kind: 'token', token: 'TOKEN' }));
}

/** Calls logout() and keeps how it settled. Undefined while it runs. */
function start(options?: LogoutOptions) {
  const call: { ended?: boolean } = {};
  void logout(page, options).then((ended) => {
    call.ended = ended;
  });
  return call;
}

beforeEach(() => {
  page = createPageState(endSession);
});

describe('in a page', () => {
  usePage();

  describe('the session of a cookie login', () => {
    beforeEach(async () => {
      await cookieLogin(ENV_ORIGIN);
    });

    test('ends in one hidden frame on the origin that holds it', () => {
      start();

      expect(onlyFrame().style).toMatchObject({ visibility: 'hidden' });
      expect(onlyInnerFrame()).toMatchObject({
        src: `${ENV_ORIGIN}${PATH}`,
        referrerPolicy: 'no-referrer',
      });
    });

    test('is over when Permit says so, and nothing is left in the page', async () => {
      const ended = logout(page);
      onlyInnerFrame().say(ENV_ORIGIN, LOGGED_OUT);

      await expect(ended).resolves.toBe(true);
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    test('is over when Permit says so up to 1 second after the load', async () => {
      const ended = logout(page);
      onlyInnerFrame().load();
      await pass(999);
      onlyInnerFrame().say(ENV_ORIGIN, LOGGED_OUT);

      await expect(ended).resolves.toBe(true);
    });

    test.each([
      ['the origin of the elements', EMBED_ORIGIN, LOGGED_OUT],
      ['another environment', OTHER_ENV_ORIGIN, LOGGED_OUT],
      ['the same host without TLS', ENV_ORIGIN.replace('https', 'http'), LOGGED_OUT],
      ['a page without an origin', 'null', LOGGED_OUT],
      ['the login page', ENV_ORIGIN, { success: true }],
      ['a page with another message', ENV_ORIGIN, { message_type: 'ready' }],
      ['a page that sends a list', ENV_ORIGIN, { message_type: ['logged_out'] }],
      ['a page that sends a text', ENV_ORIGIN, 'logged_out'],
      ['a page that sends null', ENV_ORIGIN, null],
      ['a page that sends nothing', ENV_ORIGIN, undefined],
    ])('is not over because of %s', async (_name, origin, data) => {
      const call = start();
      onlyInnerFrame().say(origin, data);
      onlyInnerFrame().load();
      await pass(999);
      expect(call).toEqual({});
      await pass(1);

      expect(call).toEqual({ ended: false });
      expect(frames()).toEqual([]);
    });

    test('a message of another origin is not looked at', () => {
      start();
      const look = vi.fn(() => 'logged_out');
      const data = Object.defineProperty({}, 'message_type', { enumerable: true, get: look });

      onlyInnerFrame().say(OTHER_ENV_ORIGIN, data);
      expect(look).not.toHaveBeenCalled();
      onlyInnerFrame().say(ENV_ORIGIN, data);
      expect(look).toHaveBeenCalledOnce();
    });

    test('is over after an empty answer, when Permit can be reached', async () => {
      const ended = logout(page);
      onlyInnerFrame().end();
      expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}/v2/healthy`);
      onlyInnerFrame().load();

      await expect(ended).resolves.toBe(true);
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    test('is not known to be over when Permit cannot be reached', async () => {
      const call = start();
      onlyInnerFrame().end();
      await pass(9999);
      expect(call).toEqual({});
      await pass(1);

      expect(call).toEqual({ ended: false });
      expect(frames()).toEqual([]);
    });

    test('is not known to be over without any answer in 10 seconds', async () => {
      const call = start();
      await pass(9999);
      expect(call).toEqual({});
      await pass(1);

      expect(call).toEqual({ ended: false });
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
    });

    test('can be ended again after no answer, and a late one no longer counts', async () => {
      const first = start();
      const lateFrame = onlyInnerFrame().contentWindow;
      await pass(10_000);
      expect(first).toEqual({ ended: false });

      const second = start();
      expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
      postToPage({ source: lateFrame, origin: ENV_ORIGIN, data: LOGGED_OUT });
      await settle();
      expect(second).toEqual({});
      onlyInnerFrame().say(ENV_ORIGIN, LOGGED_OUT);
      await settle();
      expect(second).toEqual({ ended: true });
    });

    test('is ended once', async () => {
      const first = logout(page);
      const second = logout(page);
      onlyInnerFrame().say(ENV_ORIGIN, LOGGED_OUT);

      await expect(Promise.all([first, second])).resolves.toEqual([true, false]);
      expect(frames()).toEqual([]);
    });

    test('is still there for a second call when the page takes no frame', async () => {
      const { body } = document;
      vi.stubGlobal('document', { ...document, body: null });
      await expect(logout(page)).rejects.toMatchObject({ code: 'UNSUPPORTED_ENVIRONMENT' });

      vi.stubGlobal('document', { ...document, body });
      start();
      expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
    });

    test('stays when another environment is logged out', async () => {
      const other = logout(page, { envId: OTHER_ENV_ID });
      expect(onlyInnerFrame().src).toBe(`${OTHER_ENV_ORIGIN}${PATH}`);
      onlyInnerFrame().say(OTHER_ENV_ORIGIN, LOGGED_OUT);
      await expect(other).resolves.toBe(true);

      start();
      expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
    });
  });

  test.each([
    ['no login', async () => {}],
    ['a supportsPrivateBrowser login', privateBrowserLogin],
  ])('after %s there is nothing to end', async (_name, logIn) => {
    await logIn();

    await expect(logout(page)).resolves.toBe(false);
    expect(frames()).toEqual([]);
  });

  test('after a token login an envId ends its cookie session, not the token', async () => {
    await privateBrowserLogin();

    for (let call = 1; call <= 2; call += 1) {
      const ended = logout(page, { envId: ENV_ID });
      expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
      onlyInnerFrame().say(ENV_ORIGIN, LOGGED_OUT);
      await expect(ended).resolves.toBe(false);
    }
  });

  test.each<{ name: string; options: LogoutOptions; login?: DeploymentOptions; origin: string }>([
    { name: 'the cloud', options: { envId: ENV_ID }, origin: ENV_ORIGIN },
    { name: 'an id with dashes', options: { envId: DASHED_ENV_ID }, origin: ENV_ORIGIN },
    {
      name: 'the deployment of the last login',
      options: { envId: ENV_ID },
      login: { permitApiUrl: 'https://api.example.com' },
      origin: `https://${ENV_ID}.embed.api.example.com`,
    },
    {
      name: 'the deployment that the call names',
      options: { envId: ENV_ID, permitApiUrl: 'http://localhost:8000/' },
      login: { permitApiUrl: 'https://api.example.com' },
      origin: 'http://localhost:8000',
    },
    {
      name: "a path on the page's origin, which is the cloud",
      options: { envId: ENV_ID, permitApiUrl: '/permit-api' },
      origin: ENV_ORIGIN,
    },
  ])('with an envId it ends the session on $name', async ({ options, login, origin }) => {
    if (login) await cookieLogin(OTHER_ENV_ORIGIN, login);

    const ended = logout(page, options);
    expect(onlyInnerFrame().src).toBe(`${origin}${PATH}`);
    onlyInnerFrame().say(origin, LOGGED_OUT);
    await expect(ended).resolves.toBe(true);
  });

  test('with an envId it refuses half a deployment, and asks nobody', async () => {
    const ended = logout(page, { envId: ENV_ID, embedUrl: 'https://embed.example.com' });
    await expect(ended).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
    expect(frames()).toEqual([]);
  });

  test('with an envId it uses the deployment of the login that it waits for', async () => {
    void cookieLogin(OTHER_ENV_ORIGIN, { permitApiUrl: 'https://api.example.com' });
    start({ envId: ENV_ID });
    await settle();

    expect(onlyInnerFrame().src).toBe(`https://${ENV_ID}.embed.api.example.com${PATH}`);
  });

  test('with an envId it ignores the deployment of a login that is called after it', async () => {
    void cookieLogin(OTHER_ENV_ORIGIN);
    start({ envId: ENV_ID });
    void cookieLogin(OTHER_ENV_ORIGIN, { permitApiUrl: 'https://api.example.com' });
    await settle();

    expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
  });

  test('a logout that waits ends the session that its call named', async () => {
    void cookieLogin(OTHER_ENV_ORIGIN);
    const options = { envId: ENV_ID };
    start(options);
    options.envId = OTHER_ENV_ID;
    await settle();

    expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}${PATH}`);
  });

  test('invalid options open no frame, and the elements are gone all the same', async () => {
    const remove = vi.fn();
    page.track(remove);

    await expect(logout(page, { envId: 'production' })).rejects.toMatchObject({
      name: 'ElementsError',
      code: 'INVALID_OPTIONS',
    });
    expect(frames()).toEqual([]);
    expect(remove).toHaveBeenCalledOnce();
  });
});

describe('without a page', () => {
  test('there is nothing to end', async () => {
    await expect(logout(page)).resolves.toBe(false);
  });

  test('the session of an envId cannot be ended', async () => {
    await expect(logout(page, { envId: ENV_ID })).rejects.toMatchObject({
      code: 'UNSUPPORTED_ENVIRONMENT',
    });
  });
});
