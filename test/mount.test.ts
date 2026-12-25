import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { mount } from '#src/mount';
import { createPageState, type PageState, type Session } from '#src/session';
import type { DeploymentOptions, ElementOptions } from '#src/types';
import {
  addContainer,
  EMBED_ORIGIN,
  ENV_ID,
  ENV_ORIGIN,
  FakeFrame,
  frames,
  listenerCount,
  onlyFrame,
  OTHER_ENV_ID,
  pass,
  postToPage,
  usePage,
} from '#test/support/page';

const MEMBERS: ElementOptions = { element: 'members', envId: ENV_ID };
const COOKIE: Session = { kind: 'cookie', origin: ENV_ORIGIN };
const TOKEN: Session = { kind: 'token', token: 'permit_session=A' };
const OTHER_TOKEN: Session = { kind: 'token', token: 'permit_session=B' };
const TOKEN_POST = {
  data: { type: 'permitToken', permitToken: 'permit_session=A' },
  targetOrigin: EMBED_ORIGIN,
};
const RECEIVED = { message: 'TokenReceivedSuccessfully', type: 'permitTokenReceived' };

let page: PageState;

function logIn(session: Session, deployment: DeploymentOptions = {}): Promise<true> {
  page.setDeployment(deployment);
  return page.logIn(async () => session);
}

async function logInAndMount(element: string): Promise<void> {
  await logIn(TOKEN);
  mount(page, addContainer(), { ...MEMBERS, element });
}

function postsTo(frame: FakeFrame): unknown[] {
  return frame.contentWindow?.received ?? [];
}

function invalid(text: string): unknown {
  return expect.objectContaining({
    code: 'INVALID_OPTIONS',
    message: expect.stringContaining(text),
  });
}

test('without a page mount() is refused', () => {
  const state = createPageState(async () => true);

  expect(() => mount(state, {} as HTMLElement, MEMBERS)).toThrow(
    expect.objectContaining({ code: 'UNSUPPORTED_ENVIRONMENT' }),
  );
});

describe('in a page', () => {
  usePage();
  beforeEach(() => {
    page = createPageState(async () => true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('the iframe', () => {
    test('fills its container and has a title', async () => {
      await logIn(COOKIE);
      const container = addContainer();
      const { iframe } = mount(page, container, { ...MEMBERS, tenantKey: 'acme' });

      expect(iframe).toBe(onlyFrame());
      expect(iframe.parentElement).toBe(container);
      expect(iframe).toMatchObject({
        src: `https://embed.permit.io/members?envId=${ENV_ID}&tenantKey=acme`,
        title: 'Permit Elements',
        width: '100%',
        height: '100%',
        style: { border: 'none', display: 'block' },
      });
    });

    test('is removed by unmount(), which can be called twice', async () => {
      await logIn(COOKIE);
      const first = mount(page, addContainer(), MEMBERS);
      const second = mount(page, addContainer(), MEMBERS);

      first.unmount();
      first.unmount();
      expect(frames()).toEqual([second.iframe]);
    });

    test.each([
      ['login', () => logIn(COOKIE)],
      ['logout', () => page.logOut(() => {})],
    ])('is removed when %s is called', async (_name, call) => {
      await logIn(COOKIE);
      mount(page, addContainer(), MEMBERS);

      const called = call();
      expect(frames()).toEqual([]);
      await called;
    });
  });

  describe('when it may mount', () => {
    test('without a login, for a session from before a reload', async () => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      await pass(30_000);

      expect(onlyFrame().src).toBe(`https://embed.permit.io/members?envId=${ENV_ID}`);
      expect(postsTo(onlyFrame())).toEqual([]);
    });

    test('not while a login runs, nor after a failed one', async () => {
      const login = page.logIn(() => Promise.reject(new Error('refused')));

      expect(() => mount(page, addContainer(), MEMBERS)).toThrow(invalid('still running'));
      await expect(login).rejects.toThrow('refused');
      expect(() => mount(page, addContainer(), MEMBERS)).toThrow(invalid('login() first'));
      expect(frames()).toEqual([]);
    });

    test('not for another environment than that of the session', async () => {
      await logIn(COOKIE);

      expect(() => mount(page, addContainer(), { ...MEMBERS, envId: OTHER_ENV_ID })).toThrow(
        invalid('envId'),
      );
      expect(frames()).toEqual([]);
    });

    test('for any environment when the session does not name one', async () => {
      await logIn({ kind: 'cookie', origin: 'http://localhost:8000' });

      expect(() => mount(page, addContainer(), MEMBERS)).not.toThrow();
    });

    test.each([
      [
        'an invalid option',
        () => mount(page, addContainer(), { ...MEMBERS, envId: 'production' }),
        'envId',
      ],
      ['no container', () => mount(page, null as unknown as HTMLElement, MEMBERS), 'container'],
    ])('not with %s', (_name, call, text) => {
      expect(call).toThrow(invalid(text));
      expect(frames()).toEqual([]);
    });
  });

  test('a cookie session has no token to protect, so any embedUrl is taken', async () => {
    await logIn(COOKIE);
    mount(page, addContainer(), { ...MEMBERS, embedUrl: 'https://embed.example.com' });

    expect(onlyFrame().src).toBe(`https://embed.example.com/members?envId=${ENV_ID}`);
  });

  describe('the token of a private browser login', () => {
    beforeEach(async () => {
      await logIn(TOKEN);
    });

    test('is announced in the address and not a part of it', () => {
      mount(page, addContainer(), MEMBERS);

      expect(onlyFrame().src).toBe(
        `https://embed.permit.io/members?envId=${ENV_ID}&elementsToken=true`,
      );
    });

    test('is posted to the loaded element until it confirms', async () => {
      mount(page, addContainer(), MEMBERS);
      const frame = onlyFrame();
      await pass(60_000);
      expect(postsTo(frame)).toEqual([]);

      frame.load();
      expect(postsTo(frame)).toEqual([TOKEN_POST]);
      await pass(800);
      expect(postsTo(frame)).toEqual([TOKEN_POST, TOKEN_POST, TOKEN_POST]);

      frame.say(EMBED_ORIGIN, RECEIVED);
      await pass(60_000);
      expect(postsTo(frame)).toHaveLength(3);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(console.error).not.toHaveBeenCalled();
    });

    test('goes to the origin of the embedUrl', async () => {
      await logIn(TOKEN, { embedUrl: 'http://localhost:3000/embed' });
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();

      expect(postsTo(onlyFrame())).toEqual([
        { ...TOKEN_POST, targetOrigin: 'http://localhost:3000' },
      ]);
    });

    test.each([
      { login: 'the cloud', deployment: {}, embedUrl: 'https://embed.example.com' },
      {
        login: 'another deployment',
        deployment: { embedUrl: 'https://embed.example.com' },
        embedUrl: EMBED_ORIGIN,
      },
    ])('does not leave $login that its login names', async ({ deployment, embedUrl }) => {
      await logIn(TOKEN, deployment);

      expect(() => mount(page, addContainer(), { ...MEMBERS, embedUrl })).toThrow(
        invalid('embedUrl is not that of the login'),
      );
      expect(frames()).toEqual([]);
    });

    test('takes the embedUrl of its login with another path', async () => {
      mount(page, addContainer(), { ...MEMBERS, embedUrl: `${EMBED_ORIGIN}/v2` });
      onlyFrame().load();

      expect(postsTo(onlyFrame())).toEqual([TOKEN_POST]);
    });

    test('is posted for 30 seconds, and the failure is written without it', async () => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      await pass(29_999);
      expect(postsTo(onlyFrame())).toHaveLength(75);
      expect(console.error).not.toHaveBeenCalled();

      await pass(60_000);
      expect(postsTo(onlyFrame())).toHaveLength(75);
      expect(listenerCount()).toBe(0);
      expect(vi.mocked(console.error).mock.calls).toEqual([
        [expect.stringMatching(/https:\/\/embed\.permit\.io.*element_bearer_token of loginAs/u)],
      ]);
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('permit_session');
    });

    test('is posted again after a reload', () => {
      mount(page, addContainer(), MEMBERS);
      const frame = onlyFrame();
      frame.load();
      frame.say(EMBED_ORIGIN, RECEIVED);
      frame.load();

      expect(postsTo(frame)).toEqual([TOKEN_POST, TOKEN_POST]);
    });

    test('has 30 seconds again after a reload', async () => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      await pass(20_000);
      onlyFrame().load();
      expect(listenerCount()).toBe(1);
      await pass(20_000);

      expect(console.error).not.toHaveBeenCalled();
    });

    test('follows an element that moves in the page', async () => {
      const { iframe } = mount(page, addContainer(), MEMBERS);
      const frame = onlyFrame();
      frame.load();
      const { contentWindow: earlier } = frame;
      addContainer().append(iframe);
      frame.load();
      await pass(400);

      expect(earlier?.received).toEqual([TOKEN_POST]);
      expect(postsTo(frame)).toEqual([TOKEN_POST, TOKEN_POST]);
    });

    test('is not reported as missing for an element that the page took away', async () => {
      const container = addContainer();
      mount(page, container, MEMBERS);
      const frame = onlyFrame();
      frame.load();
      container.remove();
      await pass(60_000);

      expect(console.error).not.toHaveBeenCalled();
      expect(listenerCount()).toBe(0);
      addContainer().append(container);
      frame.load();
      expect(postsTo(frame)).toEqual([TOKEN_POST]);
    });

    test('reaches an element that is mounted again', () => {
      mount(page, addContainer(), MEMBERS).unmount();
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();

      expect(postsTo(onlyFrame())).toEqual([TOKEN_POST]);
    });

    test('reaches two elements, and each confirms for itself', async () => {
      mount(page, addContainer(), MEMBERS);
      mount(page, addContainer(), { ...MEMBERS, element: 'audit-logs' });
      const [first, second] = frames() as [FakeFrame, FakeFrame];
      first.load();
      second.load();
      first.say(EMBED_ORIGIN, RECEIVED);
      await pass(400);

      expect(postsTo(first)).toEqual([TOKEN_POST]);
      expect(postsTo(second)).toEqual([TOKEN_POST, TOKEN_POST]);
    });

    test('goes to no other frame, not even one with the same address', async () => {
      mount(page, addContainer(), MEMBERS);
      const frame = onlyFrame();
      const foreign = new FakeFrame();
      foreign.src = frame.src;
      addContainer().append(foreign as unknown as HTMLElement);
      foreign.load();
      frame.load();
      await pass(400);

      expect(postsTo(foreign)).toEqual([]);
      expect(postsTo(frame)).toHaveLength(2);
    });

    test.each<[string, (frame: FakeFrame) => void]>([
      ['another window', () => postToPage({ source: {}, origin: EMBED_ORIGIN, data: RECEIVED })],
      ['another origin', (frame) => frame.say('https://example.com', RECEIVED)],
      ['another message', (frame) => frame.say(EMBED_ORIGIN, { type: 'other' })],
      ['no data', (frame) => frame.say(EMBED_ORIGIN, null)],
      ['a text', (frame) => frame.say(EMBED_ORIGIN, 'permitTokenReceived')],
    ])('is not confirmed by %s', async (_name, answer) => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      answer(onlyFrame());
      await pass(400);

      expect(postsTo(onlyFrame())).toHaveLength(2);
    });

    test('a page of another origin in the frame has its messages left unread', () => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      const read = vi.fn(() => 'permitTokenReceived');
      const data = Object.defineProperty({}, 'type', { get: read, enumerable: true });
      onlyFrame().say('https://example.com', data);

      expect(read).not.toHaveBeenCalled();
    });

    test.each<[string, (unmount: () => void) => unknown]>([
      ['unmount()', (unmount) => unmount()],
      ['login()', () => logIn(OTHER_TOKEN)],
      ['logout()', () => page.logOut(() => {})],
    ])('stops with %s, also when the page keeps the iframe', async (_name, stop) => {
      const { iframe, unmount } = mount(page, addContainer(), MEMBERS);
      const frame = onlyFrame();
      const { contentWindow: element } = frame;
      frame.load();
      const stopped = stop(unmount);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      await stopped;

      addContainer().append(iframe);
      frame.load();
      await pass(60_000);
      expect(element?.received).toEqual([TOKEN_POST]);
      expect(postsTo(frame)).toEqual([]);
      expect(console.error).not.toHaveBeenCalled();
    });

    test('is that of the last login', async () => {
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      await logIn(OTHER_TOKEN);
      mount(page, addContainer(), MEMBERS);
      onlyFrame().load();
      await pass(400);

      const data = { type: 'permitToken', permitToken: 'permit_session=B' };
      const post = { data, targetOrigin: EMBED_ORIGIN };
      expect(postsTo(onlyFrame())).toEqual([post, post]);
    });
  });

  describe('the order of the calls', () => {
    test('an element that is mounted before a private browser login is removed by it', async () => {
      mount(page, addContainer(), MEMBERS);
      await logIn(TOKEN);

      expect(frames()).toEqual([]);
    });

    test('of two components that each log in and mount, only the later one shows', async () => {
      const [first, second] = await Promise.allSettled([
        logInAndMount('members'),
        logInAndMount('audit-logs'),
      ]);

      expect(first).toEqual({ status: 'rejected', reason: invalid('still running') });
      expect(second.status).toBe('fulfilled');
      await logInAndMount('members');
      expect(onlyFrame().src).toContain('/members?');
    });
  });
});
