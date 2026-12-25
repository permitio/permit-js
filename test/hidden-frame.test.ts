import { describe, expect, test, vi } from 'vitest';

import { askHiddenFrame, type FrameMessage, requirePage } from '#src/hidden-frame';
import {
  addContainer,
  FakeWindow,
  frames,
  listenerCount,
  onlyFrame,
  onlyInnerFrame,
  pass,
  postToPage,
  sandboxPage,
  usePage,
} from '#test/support/page';

const URL = 'https://app.example.com/login';
const ORIGIN = 'https://permit.example.com';

// Takes a text from ORIGIN as the answer.
function read({ origin, data }: FrameMessage): string | undefined {
  return origin === ORIGIN && typeof data === 'string' ? data : undefined;
}

function ask() {
  return askHiddenFrame({ url: URL, limitMs: 10_000, afterLoadMs: 3000, read });
}

describe('in a page', () => {
  usePage();

  test('opens the address in one hidden frame', async () => {
    const asked = ask();
    const { src, style, referrerPolicy } = onlyFrame();

    expect(src).toBe(URL);
    expect(style).toMatchObject({ visibility: 'hidden', position: 'absolute' });
    expect(referrerPolicy).toBe('');
    await pass(10_000);
    await asked;
  });

  test('sets the referrer policy that the caller asks for', async () => {
    const asked = askHiddenFrame({
      url: URL,
      limitMs: 10_000,
      afterLoadMs: 3000,
      referrerPolicy: 'no-referrer',
      read,
    });

    expect(onlyFrame().referrerPolicy).toBe('no-referrer');
    await pass(10_000);
    await asked;
  });

  test('gives the first answer of the frame and cleans up', async () => {
    const asked = ask();
    const frame = onlyFrame();
    frame.say('https://other.example.com', 'wrong origin');
    frame.say(ORIGIN, { not: 'an answer' });
    frame.say(ORIGIN, 'first');
    frame.say(ORIGIN, 'second');

    await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'first' });
    expect(frames()).toEqual([]);
    expect(listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('takes no message from another window, or without one', async () => {
    const asked = ask();
    postToPage({ source: new FakeWindow(), origin: ORIGIN, data: 'forged' });
    postToPage({ source: null, origin: ORIGIN, data: 'forged' });
    postToPage({ source: globalThis.window, origin: ORIGIN, data: 'forged' });

    await pass(10_000);
    await expect(asked).resolves.toEqual({ kind: 'timeout' });
  });

  test('two frames at once each get their own answer', async () => {
    const asked = [ask(), ask()];
    const [first, second] = frames();
    second?.say(ORIGIN, 'for the second');
    first?.say(ORIGIN, 'for the first');

    await expect(Promise.all(asked)).resolves.toEqual([
      { kind: 'answer', answer: 'for the first' },
      { kind: 'answer', answer: 'for the second' },
    ]);
  });

  test('a frame that never loads times out at the limit, and cleans up', async () => {
    const settled = vi.fn();
    void ask().then(settled);

    await pass(9999);
    expect(settled).not.toHaveBeenCalled();
    expect(frames()).toHaveLength(1);
    await pass(1);
    expect(settled).toHaveBeenCalledWith({ kind: 'timeout' });
    expect(frames()).toEqual([]);
    expect(listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a page without an answer ends the wait, and each load starts it again', async () => {
    const settled = vi.fn();
    void ask().then(settled);
    onlyFrame().load();
    await pass(2999);
    onlyFrame().load();

    await pass(2999);
    expect(settled).not.toHaveBeenCalled();
    await pass(1);
    expect(settled).toHaveBeenCalledWith({ kind: 'loaded' });
    expect(frames()).toEqual([]);
  });

  test('an answer after the load counts', async () => {
    const asked = ask();
    onlyFrame().load();
    await pass(2999);
    onlyFrame().say(ORIGIN, 'late');

    await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'late' });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a frame that the page removes ends the wait at once, and cleans up', async () => {
    const asked = ask();
    onlyFrame().remove();
    // A frame out of the page has no window, and this message has no sender.
    postToPage({ source: null, origin: ORIGIN, data: 'forged' });

    await expect(asked).resolves.toEqual({ kind: 'removed' });
    expect(listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a frame that the page moves answers from its new window', async () => {
    const asked = ask();
    const frame = onlyFrame();
    const source = frame.contentWindow;
    addContainer().append(frame as unknown as Node);
    await pass(9000);
    postToPage({ source, origin: ORIGIN, data: 'from the old window' });
    frame.say(ORIGIN, 'from the new window');

    await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'from the new window' });
  });

  test('a load does not extend the limit', async () => {
    const asked = ask();
    await pass(9000);
    onlyFrame().load();
    await pass(1000);

    await expect(asked).resolves.toEqual({ kind: 'timeout' });
  });

  test.each([
    ['has no body', null],
    [
      'refuses the frame',
      {
        append: () => {
          throw new Error('refused');
        },
      },
    ],
    ['is not shown', { append: () => {} }],
  ])('rejects when the page %s', async (_case, body) => {
    vi.stubGlobal('document', { ...document, body });

    await expect(ask()).rejects.toMatchObject({
      name: 'ElementsError',
      code: 'UNSUPPORTED_ENVIRONMENT',
    });
    expect(listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('for an address that may have an empty answer', () => {
    const PAGE = 'https://permit.example.com/page';
    const askOnce = () =>
      askHiddenFrame({
        url: URL,
        limitMs: 10_000,
        afterLoadMs: 3000,
        ifEmpty: { answer: 'empty', pageUrl: PAGE },
        read,
      });

    test('opens the address in a frame within the hidden one', async () => {
      const asked = askOnce();

      expect(onlyFrame()).toMatchObject({ src: '', style: { visibility: 'hidden' } });
      expect(onlyInnerFrame().src).toBe(URL);
      await pass(10_000);
      await expect(asked).resolves.toEqual({ kind: 'timeout' });
      expect(frames()).toEqual([]);
    });

    test('an answer reaches the hidden frame, and one to the page itself does not count', async () => {
      const asked = askOnce();
      const { contentWindow } = onlyInnerFrame();
      postToPage({ source: contentWindow, origin: ORIGIN, data: 'to the page' });
      onlyInnerFrame().say(ORIGIN, 'to the hidden frame');

      await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'to the hidden frame' });
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    test('without a page the answer was empty, once the second address has one', async () => {
      const settled = vi.fn();
      void askOnce().then(settled);
      onlyInnerFrame().end();
      expect(onlyInnerFrame().src).toBe(PAGE);
      await pass(9999);
      expect(settled).not.toHaveBeenCalled();
      onlyInnerFrame().load();
      await pass(0);

      expect(settled).toHaveBeenCalledWith({ kind: 'answer', answer: 'empty' });
      expect(frames()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    test('without a page at the second address either there was no answer', async () => {
      const asked = askOnce();
      onlyInnerFrame().end();
      await pass(10_000);

      await expect(asked).resolves.toEqual({ kind: 'timeout' });
    });

    test('a page is no empty answer, and the second address stays closed', async () => {
      const asked = askOnce();
      onlyInnerFrame().load();
      expect(onlyInnerFrame().src).toBe(URL);
      await pass(3000);

      await expect(asked).resolves.toEqual({ kind: 'loaded' });
    });

    test('a load of the hidden frame before the answer says nothing', async () => {
      const asked = askOnce();
      onlyFrame().load();
      expect(onlyInnerFrame().src).toBe(URL);
      onlyInnerFrame().end();
      expect(onlyInnerFrame().src).toBe(PAGE);
      onlyInnerFrame().load();

      await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'empty' });
    });

    test('a load that comes as the frame goes opens nothing', async () => {
      const asked = askOnce();
      const [hidden, inner] = [onlyFrame(), onlyInnerFrame()];
      const remove = hidden.remove.bind(hidden);
      hidden.remove = () => {
        inner.end();
        remove();
      };
      await pass(10_000);
      await asked;

      expect(inner.src).toBe(URL);
    });

    test('a sandboxed page opens the address in the hidden frame itself', async () => {
      sandboxPage();
      const asked = askOnce();
      expect(onlyFrame()).toMatchObject({ src: URL, style: { visibility: 'hidden' } });
      onlyFrame().say(ORIGIN, 'to the page');

      await expect(asked).resolves.toEqual({ kind: 'answer', answer: 'to the page' });
      expect(frames()).toEqual([]);
      expect(listenerCount()).toBe(0);
    });

    test('a frame that the page removes ends the wait at once', async () => {
      const asked = askOnce();
      onlyFrame().remove();

      await expect(asked).resolves.toEqual({ kind: 'removed' });
      expect(listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  test('requirePage passes', () => {
    expect(requirePage).not.toThrow();
  });
});

test('without a page nothing is asked', async () => {
  const code = 'UNSUPPORTED_ENVIRONMENT';

  expect(requirePage).toThrow(expect.objectContaining({ code }));
  await expect(ask()).rejects.toMatchObject({ code });
});
