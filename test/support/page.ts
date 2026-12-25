import { afterEach, beforeEach, vi } from 'vitest';

export const PAGE_URL = 'https://app.example.com/';
export const ENV_ID = '0123456789abcdef0123456789abcdef';
export const DASHED_ENV_ID = '01234567-89AB-CDEF-0123-456789ABCDEF';
export const OTHER_ENV_ID = 'fedcba9876543210fedcba9876543210';
export const EMBED_ORIGIN = 'https://embed.permit.io';
export const ENV_ORIGIN = `https://${ENV_ID}.embed.api.permit.io`;
export const OTHER_ENV_ORIGIN = `https://${OTHER_ENV_ID}.embed.api.permit.io`;

/** A window. It keeps what is posted to it, and the listeners that nobody has removed. */
export class FakeWindow extends EventTarget {
  readonly received: { data: unknown; targetOrigin: string }[] = [];
  readonly listeners = new Map<unknown, string>();

  postMessage(data: unknown, targetOrigin: string): void {
    this.received.push({ data, targetOrigin });
  }

  override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
    this.listeners.set(args[1], args[0]);
    super.addEventListener(...args);
  }

  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>): void {
    if (this.listeners.get(args[1]) === args[0]) this.listeners.delete(args[1]);
    super.removeEventListener(...args);
  }
}

class FakeElement extends EventTarget {
  readonly style: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;

  get isConnected(): boolean {
    return this === page.body || (this.parentElement?.isConnected ?? false);
  }

  /** The frame whose document it is in, or null in the customer's page. */
  get frameAround(): FakeFrame | null {
    return this.parentElement?.frameAround ?? null;
  }

  append(...added: FakeElement[]): void {
    for (const child of added) {
      child.remove();
      child.parentElement = this;
      this.children.push(child);
      for (const frame of framesIn(child)) frame.enterOrLeavePage();
    }
    reportChange();
  }

  remove(): void {
    if (this.parentElement === null) return;
    const { children } = this.parentElement;
    children.splice(children.indexOf(this), 1);
    this.parentElement = null;
    for (const frame of framesIn(this)) frame.enterOrLeavePage();
    reportChange();
  }
}

/** The document of a frame without an address. It waits for what is in it from open() on. */
class FakeDocument extends FakeElement {
  readyState = 'complete';
  readonly frame: FakeFrame;

  constructor(frame: FakeFrame) {
    super();
    this.frame = frame;
  }

  override get isConnected(): boolean {
    return this.frame.isConnected;
  }

  override get frameAround(): FakeFrame {
    return this.frame;
  }

  open(): void {
    this.readyState = 'loading';
  }

  close(): void {
    if (this.readyState === 'loading') this.readyState = 'interactive';
  }
}

/** An iframe. As in a browser it has a window only in the page, and a new one after a move. */
export class FakeFrame extends FakeElement {
  src = '';
  title = '';
  width = '';
  height = '';
  referrerPolicy = '';
  contentWindow: FakeWindow | null = null;
  contentDocument: FakeDocument | null = null;

  /** A page has loaded in it. Nothing loads unless a test says so. */
  load(): void {
    this.dispatchEvent(new Event('load'));
    this.end();
  }

  /** What it waited for is over, with or without a page. The frame around it reports that once. */
  end(): void {
    const around = this.frameAround?.contentDocument;
    if (around?.readyState !== 'interactive') return;
    around.readyState = 'complete';
    around.frame.load();
  }

  /** Its page, which is on `origin`, posts `data` to the page or frame around it. */
  say(origin: string, data: unknown): void {
    if (this.contentWindow === null) throw new Error('This frame is not in the page');
    const target = this.frameAround?.contentWindow ?? page.window;
    post(target, { source: this.contentWindow, origin, data });
  }

  enterOrLeavePage(): void {
    for (const frame of this.contentDocument ? framesIn(this.contentDocument) : []) {
      frame.contentWindow = null;
    }
    this.contentWindow = this.isConnected ? new FakeWindow() : null;
    this.contentDocument = this.isConnected && !page.isSandboxed ? new FakeDocument(this) : null;
  }
}

function framesIn(element: FakeElement): FakeFrame[] {
  const own = element instanceof FakeFrame ? [element] : [];
  return [...own, ...element.children.flatMap((child) => framesIn(child))];
}

const page = {
  window: new FakeWindow(),
  body: new FakeElement(),
  observers: new Set<FakeMutationObserver>(),
  isSandboxed: false,
};

/** Imitates a page in a sandbox, which can't reach into any frame, not even a blank one. */
export function sandboxPage(): void {
  page.isSandboxed = true;
}

/** Hears of every change in the page, whatever it asked for. */
class FakeMutationObserver {
  readonly callback: () => void;

  constructor(callback: () => void) {
    this.callback = callback;
  }

  observe(): void {
    page.observers.add(this);
  }

  disconnect(): void {
    page.observers.delete(this);
  }
}

/** Tells the observers in a microtask, so after a move and not in the middle of it. */
function reportChange(): void {
  for (const observer of page.observers) {
    queueMicrotask(() => {
      if (page.observers.has(observer)) observer.callback();
    });
  }
}

interface FakeMessage {
  source: unknown;
  origin: string;
  data: unknown;
}

function post(target: FakeWindow, message: FakeMessage): void {
  target.dispatchEvent(Object.assign(new Event('message'), message));
}

/** Any window posts a message to the customer's page: a late frame, or one of nobody's. */
export function postToPage(message: FakeMessage): void {
  post(page.window, message);
}

/** The iframes in the page, in document order. Not those within them. */
export function frames(): FakeFrame[] {
  return framesIn(page.body);
}

/** The only iframe in the page. */
export function onlyFrame(): FakeFrame {
  const [frame, ...others] = frames();
  if (frame === undefined || others.length > 0) {
    throw new Error(`Expected one iframe in the page, found ${frames().length}`);
  }
  return frame;
}

/** The only iframe within the only iframe in the page. */
export function onlyInnerFrame(): FakeFrame {
  const { contentDocument } = onlyFrame();
  const [frame, ...others] = contentDocument === null ? [] : framesIn(contentDocument);
  if (frame === undefined || others.length > 0) throw new Error('Expected one iframe within it');
  return frame;
}

/** The listeners for messages, and the observers of the page, that are still there. */
export function listenerCount(): number {
  return page.window.listeners.size + page.observers.size;
}

/** A new element in the page, for mount(). */
export function addContainer(): HTMLElement {
  const container = new FakeElement();
  page.body.append(container);
  return container as unknown as HTMLElement;
}

/** Lets promises and requests settle. No time passes for the SDK. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Each turn runs what the one before started.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

/** Lets `ms` pass, with every timer in it. */
export async function pass(ms: number): Promise<void> {
  await settle();
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

/** Gives each test of the file a new page with a clock that only `pass` moves. */
export function usePage(): void {
  beforeEach(() => {
    page.window = new FakeWindow();
    page.body = new FakeElement();
    page.observers.clear();
    page.isSandboxed = false;
    vi.stubGlobal('window', page.window);
    vi.stubGlobal('MutationObserver', FakeMutationObserver);
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('location', new URL(PAGE_URL));
    vi.stubGlobal('document', {
      body: page.body,
      createElement: (name: string) => (name === 'iframe' ? new FakeFrame() : new FakeElement()),
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}
