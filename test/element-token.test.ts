import { afterEach, beforeEach, expect, type MockInstance, test, vi } from 'vitest';

import { PermitElements } from '#src/elements';
import { ElementTokens } from '#src/send-token';
import { LoginMethod } from '#src/types';

// What a supportsPrivateBrowser login does after its request: it gives the token to the element.
const PAGE = 'https://app.example.com/';
const ELEMENT = 'https://embed.example.com/element?elementsToken=true';
const OTHER_ELEMENT = 'https://embed.example.com/audit?elementsToken=true';
const ORIGIN = 'https://embed.example.com';
const MINUTE = 60_000;

interface Frame {
  src: string;
  contentWindow: { postMessage: MockInstance };
}
let frames: Frame[];
let listeners: Set<(event: unknown) => void>;
let elements: PermitElements;
let fetchMock: MockInstance<typeof fetch>;

beforeEach(() => {
  frames = [];
  listeners = new Set();
  elements = new PermitElements();
  vi.stubGlobal('document', { baseURI: PAGE, querySelectorAll: () => frames });
  vi.stubGlobal('window', {
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  });
  fetchMock = vi.spyOn(globalThis, 'fetch');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Logs in for an element. The login route answers with `token`. */
function logIn(token: string, elementIframeUrl = ELEMENT): Promise<boolean> {
  fetchMock.mockImplementationOnce(async () => Response.json({ url: token }));
  return elements.login({
    loginMethod: LoginMethod.supportsPrivateBrowser,
    loginUrl: `${PAGE}login`,
    elementIframeUrl,
  });
}

function mount(src = ELEMENT): Frame {
  const frame = { src, contentWindow: { postMessage: vi.fn() } };
  frames.push(frame);
  return frame;
}

/** The tokens that `frame` was sent, in order. */
function sent(frame: Frame): string[] {
  return frame.contentWindow.postMessage.mock.calls.map(([message, origin]) => {
    expect(origin).toBe(new URL(frame.src).origin);
    expect(message.type).toBe('permitToken');
    return message.permitToken;
  });
}

function post(frame: Frame, data: unknown, origin = ORIGIN): void {
  for (const listener of listeners) {
    listener({ origin, source: frame.contentWindow, data });
  }
}

const CONFIRMED = { type: 'permitTokenReceived' };

/** Nothing is left that holds a token. */
function expectNothingRuns(): void {
  expect(vi.getTimerCount()).toBe(0);
  expect(listeners.size).toBe(0);
}

test('only the confirmation of the element ends the delivery', async () => {
  const frame = mount();
  const other = mount(OTHER_ELEMENT);
  await expect(logIn('token')).resolves.toBe(true);
  vi.advanceTimersByTime(400);
  expect(sent(frame)).toEqual(['token']);

  post(other, CONFIRMED);
  post(frame, CONFIRMED, 'https://other.example.com');
  post(frame, { type: 'other' });
  post(frame, null);
  vi.advanceTimersByTime(400);
  expect(sent(frame)).toEqual(['token', 'token']);

  post(frame, CONFIRMED);
  expectNothingRuns();
  expect(sent(other)).toEqual([]);
  expect(console.warn).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
});

test('the element gets its token for 30 seconds from when it is on the page', async () => {
  await logIn('token');
  vi.advanceTimersByTime(MINUTE);
  const frame = mount();
  vi.advanceTimersByTime(1200 + 30_000);
  expect(sent(frame)).toHaveLength(75);
  expect(console.error).not.toHaveBeenCalled();

  vi.advanceTimersByTime(MINUTE);
  expect(sent(frame)).toHaveLength(75);
  expect(vi.mocked(console.error).mock.calls).toEqual([
    ['Permit Elements iframe did not confirm token delivery'],
  ]);
  expectNothingRuns();
});

test('the search for the element has no end, and says once that nothing was found', async () => {
  await logIn('example-token');
  vi.advanceTimersByTime(19_000);
  expect(console.warn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(console.warn).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60 * MINUTE);
  expect(console.warn).toHaveBeenCalledTimes(1);
  expect(console.error).not.toHaveBeenCalled();
  const [text] = vi.mocked(console.warn).mock.calls[0] ?? [];
  expect(text).toMatch(/^\[@permitio\/permit-js\] .*elementIframeUrl/u);
  expect(text).not.toContain('example');

  const frame = mount();
  vi.advanceTimersByTime(1600);
  expect(new Set(sent(frame))).toEqual(new Set(['example-token']));

  // Each login says it once.
  await logIn('next-token', OTHER_ELEMENT);
  vi.advanceTimersByTime(MINUTE);
  expect(console.warn).toHaveBeenCalledTimes(2);
});

test('the next login for an element replaces the token that is on its way', async () => {
  await logIn('first');
  vi.advanceTimersByTime(5000);
  await logIn('second');
  const frame = mount();
  vi.advanceTimersByTime(5000);
  expect(new Set(sent(frame))).toEqual(new Set(['second']));

  await logIn('third');
  const before = sent(frame).length;
  vi.advanceTimersByTime(5000);
  expect(new Set(sent(frame).slice(before))).toEqual(new Set(['third']));
});

test('an address has one token on its way at most', () => {
  const tokens = new ElementTokens();
  const frame = mount();
  tokens.send('first', new URL(ELEMENT));
  tokens.send('second', new URL(ELEMENT));
  vi.advanceTimersByTime(400);
  expect(sent(frame)).toEqual(['second']);
  tokens.stop(new URL(ELEMENT));
  expectNothingRuns();
});

test('a path and a URL can name the same element', async () => {
  await logIn('first', '/element');
  await logIn('second', `${PAGE}element`);
  const frame = mount(`${PAGE}element`);
  vi.advanceTimersByTime(2000);
  expect(new Set(sent(frame))).toEqual(new Set(['second']));
});

test('a login that starts ends the delivery before it, also when it is refused', async () => {
  const frame = mount();
  await logIn('first');
  fetchMock.mockImplementationOnce(async () => Response.json({}, { status: 403 }));
  const refused = elements.login({
    loginMethod: LoginMethod.supportsPrivateBrowser,
    loginUrl: `${PAGE}login`,
    elementIframeUrl: ELEMENT,
  });
  await expect(refused).rejects.toThrow('Error while trying to login');
  vi.advanceTimersByTime(MINUTE);
  expect(sent(frame)).toEqual([]);
  expectNothingRuns();
});

// Two elements with a login each both get their token.
test('a login for another element leaves the delivery to the first one', async () => {
  await Promise.all([logIn('people'), logIn('audit', OTHER_ELEMENT)]);
  const [people, audit] = [mount(), mount(OTHER_ELEMENT)];
  vi.advanceTimersByTime(1600);
  expect(sent(people)).toEqual(['people']);
  expect(sent(audit)).toEqual(['audit']);
  post(people, CONFIRMED);
  vi.advanceTimersByTime(400);
  expect(sent(people)).toEqual(['people']);
  expect(sent(audit)).toEqual(['audit', 'audit']);
});

test('a confirmation from before the first send does not end the delivery', async () => {
  const frame = mount();
  await logIn('first');
  vi.advanceTimersByTime(400);
  await logIn('second');
  post(frame, CONFIRMED);
  vi.advanceTimersByTime(400);
  expect(sent(frame)).toEqual(['first', 'second']);
  post(frame, CONFIRMED);
  expectNothingRuns();
});

test('logout ends every delivery at once', async () => {
  const [people, audit] = [mount(), mount(OTHER_ELEMENT)];
  await logIn('people');
  await logIn('audit', OTHER_ELEMENT);
  vi.advanceTimersByTime(400);
  const signedOut = elements.logout();
  expectNothingRuns();
  await expect(signedOut).resolves.toBe(false);
  vi.advanceTimersByTime(MINUTE);
  expect(sent(people)).toEqual(['people']);
  expect(sent(audit)).toEqual(['audit']);
});

test('logout ends the delivery of a login that was still running', async () => {
  const frame = mount();
  const running = logIn('token');
  const signedOut = elements.logout();
  await expect(running).resolves.toBe(true);
  await expect(signedOut).resolves.toBe(false);
  expectNothingRuns();

  await logIn('next');
  vi.advanceTimersByTime(400);
  expect(sent(frame)).toEqual(['next']);
});

test('logout ends every login that was called before it', async () => {
  const [people, audit] = [mount(), mount(OTHER_ELEMENT)];
  const first = logIn('people');
  let answer!: (response: Response) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const second = elements.login({
    loginMethod: LoginMethod.supportsPrivateBrowser,
    loginUrl: `${PAGE}login`,
    elementIframeUrl: OTHER_ELEMENT,
  });
  const signedOut = elements.logout();
  const next = logIn('next');

  // The first login is over, and the logout still waits for the second one.
  await expect(first).resolves.toBe(true);
  vi.advanceTimersByTime(5000);
  expect(sent(people)).toEqual([]);

  answer(Response.json({ url: 'audit' }));
  await expect(second).resolves.toBe(true);
  await expect(signedOut).resolves.toBe(false);
  await expect(next).resolves.toBe(true);
  vi.advanceTimersByTime(400);
  expect(sent(people)).toEqual(['next']);
  expect(sent(audit)).toEqual([]);
});

test('logout ends the deliveries at its call, also when it waits for another login', async () => {
  const frame = mount();
  await logIn('token');
  fetchMock.mockImplementationOnce(() => new Promise(() => {}));
  const waiting = elements.login({
    loginMethod: LoginMethod.bearer,
    loginUrl: `${PAGE}login`,
    token: 'bearer',
  });
  const signedOut = elements.logout();
  vi.advanceTimersByTime(9000);
  expect(sent(frame)).toEqual([]);
  vi.advanceTimersByTime(1000);
  await expect(waiting).rejects.toThrow('longer than 10 seconds');
  await expect(signedOut).resolves.toBe(false);
});

test('logout ends the deliveries also when it refuses its address', async () => {
  const frame = mount();
  await logIn('token');
  await expect(elements.logout('data:text/html,')).rejects.toThrow('http(s) URL');
  vi.advanceTimersByTime(MINUTE);
  expect(sent(frame)).toEqual([]);
  expectNothingRuns();
});

test('login refuses an elementIframeUrl that is not http or https before a request', async () => {
  for (const elementIframeUrl of ['data:text/plain,test', 'about:blank', 'https://']) {
    await expect(
      elements.login({
        loginMethod: LoginMethod.supportsPrivateBrowser,
        loginUrl: `${PAGE}login`,
        elementIframeUrl,
      }),
    ).rejects.toThrow('login: elementIframeUrl must be an http(s) URL');
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expectNothingRuns();
});
