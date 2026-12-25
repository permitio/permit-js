import { beforeEach, expect, test, vi } from 'vitest';

import manifest from '#package.json' with { type: 'json' };
import type { Elements } from '#src/index';
import { answerRequests, sentRequests, useNetwork } from '#test/support/network';
import {
  addContainer,
  DASHED_ENV_ID,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  frames,
  listenerCount,
  onlyFrame,
  onlyInnerFrame,
  OTHER_ENV_ORIGIN,
  pass,
  settle,
  usePage,
} from '#test/support/page';

usePage();
useNetwork();

// The calls as an app makes them, on an instance of its own for each test.
let elements: Elements;
beforeEach(async () => {
  Reflect.deleteProperty(globalThis, Symbol.for(`@permitio/permit-js@${manifest.version}`));
  vi.resetModules();
  ({
    default: { elements },
  } = await import('#src/index'));
});

test('cookie login, mount, tenant switch, logout', async () => {
  const first = elements.login({ loginUrl: '/login' });
  await settle();
  expect(onlyFrame().src).toBe('/login');
  onlyFrame().say(ENV_ORIGIN, { success: true });
  await expect(first).resolves.toBe(true);
  elements.mount(addContainer(), { element: 'users', envId: DASHED_ENV_ID });
  expect(onlyFrame().src).toBe(`${EMBED_ORIGIN}/users?envId=${ENV_ID}`);

  const second = elements.login({ loginUrl: '/login', tenant: 'b' });
  expect(frames()).toEqual([]);
  await settle();
  onlyFrame().say(OTHER_ENV_ORIGIN, { success: true });
  await second;
  await settle();
  expect(onlyInnerFrame().src).toBe(`${ENV_ORIGIN}/v2/auth/logout?notify=1`);
  expect(onlyInnerFrame().referrerPolicy).toBe('no-referrer');
  expect(() => elements.mount(addContainer(), { element: 'users', envId: ENV_ID })).toThrow(
    'is not the environment',
  );
  onlyInnerFrame().say(ENV_ORIGIN, { message_type: 'logged_out' });
  await settle();

  const out = elements.logout();
  expect(onlyInnerFrame().src).toBe(`${OTHER_ENV_ORIGIN}/v2/auth/logout?notify=1`);
  onlyInnerFrame().load();
  await pass(1000);
  await expect(out).resolves.toBe(false);
  const again = elements.logout({ envId: ENV_ID });
  onlyInnerFrame().say(ENV_ORIGIN, { message_type: 'logged_out' });
  await expect(again).resolves.toBe(true);
  expect(listenerCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('bearer login posts to a relative address and then opens the answered one', async () => {
  const address = `${ENV_ORIGIN}/v2/auth/login_elements?token=x`;
  answerRequests(() => Response.json({ url: address }));
  const done = elements.login({ loginMethod: 'bearer', loginUrl: '/login', token: 'TOKEN' });
  await settle();
  expect(sentRequests()).toEqual([
    {
      url: 'https://app.example.com/login',
      method: 'POST',
      credentials: 'include',
      redirect: 'follow',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer TOKEN',
      },
      body: '{}',
    },
  ]);
  expect(onlyFrame().src).toBe(address);
  onlyFrame().say(OTHER_ENV_ORIGIN, { success: true });
  onlyFrame().say(EMBED_ORIGIN, { success: false, error: 'User not found' });
  await expect(done).rejects.toMatchObject({ code: 'USER_NOT_FOUND', message: 'User not found' });
});

test('private browser login hands the token over at each load, also after a move', async () => {
  answerRequests(() => Response.json({ url: 'ELEMENT-TOKEN' }));
  await elements.login({ loginMethod: 'supportsPrivateBrowser', loginUrl: '/login' });
  expect(elements.isConnected).toBe(true);
  const { iframe, unmount } = elements.mount(addContainer(), { element: 'users', envId: ENV_ID });
  const frame = onlyFrame();
  expect(iframe).toBe(frame);
  await pass(5000);
  expect(frame.contentWindow?.received).toEqual([]);
  frame.load();
  await pass(800);
  expect(frame.contentWindow?.received).toEqual(
    Array.from({ length: 3 }, () => ({
      data: { type: 'permitToken', permitToken: 'ELEMENT-TOKEN' },
      targetOrigin: EMBED_ORIGIN,
    })),
  );
  frame.say(EMBED_ORIGIN, { type: 'permitTokenReceived' });
  await pass(800);
  expect(frame.contentWindow?.received).toHaveLength(3);
  const before = frame.contentWindow;
  addContainer().append(iframe);
  expect(frame.contentWindow).not.toBe(before);
  frame.load();
  await pass(400);
  expect(frame.contentWindow?.received).toHaveLength(2);
  unmount();
  expect(frames()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  await expect(elements.logout()).resolves.toBe(false);
});

test('approve uses the deployment of the last login; elementUrl its embedUrl', async () => {
  const deployment = { permitApiUrl: 'http://localhost:8000', embedUrl: 'http://localhost:3000/' };
  const done = elements.login({ loginUrl: '/login', ...deployment });
  await settle();
  onlyFrame().say('http://localhost:8000', { success: true });
  await done;
  answerRequests(() => Response.json({ id: '1', key: 'k' }));
  const invite = { inviteCode: 'a/b', email: 'a@example.com', token: 'T', envId: ENV_ID };
  await expect(elements.approve(invite)).resolves.toEqual({ id: '1', key: 'k' });
  expect(sentRequests()[0]?.url).toBe(
    `http://localhost:8000/v2/auth/${ENV_ID}/user_invites/a%2Fb/approve`,
  );
  expect(elements.elementUrl({ element: 'users', envId: ENV_ID })).toBe(
    `http://localhost:3000/users?envId=${ENV_ID}`,
  );
  answerRequests(() => Response.json({ detail: 'x' }, { status: 409 }));
  await expect(elements.approve(invite)).rejects.toMatchObject({
    name: 'ApproveError',
    status: 409,
  });
});
