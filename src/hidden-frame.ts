import { ElementsError } from '#src/errors';

/** A message of a frame. Nobody has checked its origin or the shape of its data yet. */
export interface FrameMessage {
  readonly origin: string;
  readonly data: unknown;
}

interface FrameQuestion<T> {
  readonly url: string;
  /** How long the frame may take in total. */
  readonly limitMs: number;
  /** How long it may still take once a page has loaded in it. Another load starts this again. */
  readonly afterLoadMs: number;
  /** For a frame that opens an address of Permit. The page's own policy when left out. */
  readonly referrerPolicy?: 'no-referrer' | undefined;
  /**
   * For a `url` whose answer can be empty, such as a 204: what that means. In some browsers it
   * looks like a failed connection. So `pageUrl`, an address of the same server that always has a
   * page, is opened after it, and `answer` counts only when that page loads. Only a failure that is
   * over by then goes unnoticed.
   */
  readonly ifEmpty?: { readonly answer: T; readonly pageUrl: string } | undefined;
  /** The answer in a message, or undefined to wait for the next one. It checks the origin. */
  readonly read: (message: FrameMessage) => T | undefined;
}

type FrameAnswer<T> =
  | { readonly kind: 'answer'; readonly answer: T }
  /** A page loaded and gave no answer in `afterLoadMs`. */
  | { readonly kind: 'loaded' }
  /** No answer in `limitMs`. */
  | { readonly kind: 'timeout' }
  /** The page took the frame away. */
  | { readonly kind: 'removed' };

/** Throws UNSUPPORTED_ENVIRONMENT where there is no page, such as on a server. */
export function requirePage(): void {
  if (globalThis.document === undefined) {
    throw new ElementsError(
      'UNSUPPORTED_ENVIRONMENT',
      'Permit Elements needs a browser page. Call it in the browser, not on the server.',
    );
  }
}

/**
 * Passes on the messages that exactly `source` posts to `target`, until the result is called.
 * `source` is asked at each message: a frame gets a new window when it moves in the page.
 */
export function listen(
  source: () => Window | null,
  receive: (message: FrameMessage) => void,
  target: Window = globalThis.window,
): () => void {
  const onMessage = ({ source: sender, origin, data }: MessageEvent<unknown>) => {
    // Both are null for a frame out of the page and a message without a sender.
    if (sender !== null && sender === source()) receive({ origin, data });
  };
  target.addEventListener('message', onMessage);
  return () => target.removeEventListener('message', onMessage);
}

/** Where a frame is, and who hears of it. */
interface Place {
  /** The hidden frame in the page: the frame itself, or the one around it. */
  readonly inPage: HTMLIFrameElement;
  /** Gets the messages that the frame posts to its parent. */
  readonly target: Window;
  /** The document of the frame around it. */
  readonly around?: Document;
}

function addHidden(iframe: HTMLIFrameElement): Window {
  Object.assign(iframe.style, {
    visibility: 'hidden',
    position: 'absolute',
    top: '-10px',
    left: '-10px',
    width: '1px',
    height: '1px',
  });
  try {
    document.body.append(iframe);
  } catch {
    // Without a body the frame has no window either, which is reported below.
  }
  const { contentWindow } = iframe;
  if (contentWindow === null) {
    throw new ElementsError(
      'UNSUPPORTED_ENVIRONMENT',
      'Permit Elements could not add a frame to the page. Call it once the page has a body.',
    );
  }
  return contentWindow;
}

function placeInPage(frame: HTMLIFrameElement): Place {
  addHidden(frame);
  return { inPage: frame, target: globalThis.window };
}

/**
 * Puts `frame` into a blank frame, which fires `load` when `frame` waits no longer: also after an
 * empty answer, for which `frame` itself fires none. Undefined in a sandboxed page, which can't
 * reach into the blank frame.
 */
function placeWithin(frame: HTMLIFrameElement): Place | undefined {
  const inPage = document.createElement('iframe');
  const target = addHidden(inPage);
  const around = inPage.contentDocument;
  if (around === null) {
    inPage.remove();
    return undefined;
  }
  // Only a document that a script has opened waits for a frame that is added to it.
  around.open();
  around.append(frame);
  around.close();
  return { inPage, target, around };
}

/**
 * Opens `url` in a hidden frame and waits for a message of that frame's own window that `read`
 * takes as the answer. The frame is in the page when this returns, and gone when the promise
 * settles. Rejects with UNSUPPORTED_ENVIRONMENT when the frame can't be added.
 */
export async function askHiddenFrame<T>(question: FrameQuestion<T>): Promise<FrameAnswer<T>> {
  requirePage();
  const { url, ifEmpty, referrerPolicy } = question;
  const frame = document.createElement('iframe');
  if (referrerPolicy !== undefined) frame.referrerPolicy = referrerPolicy;
  frame.src = url;
  let settle!: (answer: FrameAnswer<T>) => void;
  const settled = new Promise<FrameAnswer<T>>((resolve) => {
    settle = resolve;
  });
  let afterLoad: ReturnType<typeof setTimeout> | undefined;
  frame.addEventListener('load', () => {
    clearTimeout(afterLoad);
    afterLoad = setTimeout(() => settle({ kind: 'loaded' }), question.afterLoadMs);
  });
  const { inPage, target, around } = (ifEmpty && placeWithin(frame)) ?? placeInPage(frame);
  const onEnd = () => {
    // A page has loaded, or this is the `load` of the blank frame's own page, which can come late.
    if (afterLoad !== undefined || around?.readyState !== 'complete' || !ifEmpty) return;
    frame.addEventListener('load', () => settle({ kind: 'answer', answer: ifEmpty.answer }));
    frame.src = ifEmpty.pageUrl;
  };
  inPage.addEventListener('load', onEnd);
  const removal = new MutationObserver(() => {
    if (!inPage.isConnected) settle({ kind: 'removed' });
  });
  removal.observe(document, { childList: true, subtree: true });
  const receive = (message: FrameMessage) => {
    const answer = question.read(message);
    if (answer !== undefined) settle({ kind: 'answer', answer });
  };
  const stopListening = listen(() => frame.contentWindow, receive, target);
  const limit = setTimeout(() => settle({ kind: 'timeout' }), question.limitMs);
  try {
    return await settled;
  } finally {
    clearTimeout(limit);
    clearTimeout(afterLoad);
    stopListening();
    // Some browsers fire it when a frame that still waits is removed.
    inPage.removeEventListener('load', onEnd);
    removal.disconnect();
    inPage.remove();
  }
}
