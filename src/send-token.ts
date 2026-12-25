const LOOKUP_INTERVAL_MS = 1200;
// About 20 seconds. The search goes on after it, because an app can log in long before it shows
// the element.
const LOOKUPS_BEFORE_WARNING = 18;
const SEND_INTERVAL_MS = 400;
// 30 seconds, which is also how long an element waits for a token after it has loaded.
const MAX_SENDS = 75;

/** The tokens on their way from this page to its elements, at most one for each address. */
export class ElementTokens {
  private readonly deliveries = new Map<string, () => void>();

  /**
   * Looks for the iframe whose `src` is `address`, and then sends it `token` until it confirms.
   * Replaces a token that is on its way to the same address.
   */
  send(token: string, address: URL): void {
    const { href, origin } = address;
    this.stop(address);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let target: Window | null | undefined;
    let lookups = 0;
    let sends = 0;

    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      this.deliveries.delete(href);
    };
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === target &&
        event.origin === origin &&
        event.data?.type === 'permitTokenReceived'
      ) {
        stop();
      }
    };
    const post = () => {
      if (sends === MAX_SENDS) {
        stop();
        console.error('Permit Elements iframe did not confirm token delivery');
        return;
      }
      timer = setTimeout(post, SEND_INTERVAL_MS);
      target?.postMessage({ type: 'permitToken', permitToken: token }, origin);
      sends += 1;
      // The element's answer doesn't say which token it got. One that arrives before this token
      // was sent is for an earlier one, so it is not listened for until now.
      window.addEventListener('message', onMessage);
    };
    const search = () => {
      const frames = [...document.querySelectorAll('iframe')];
      target = frames.find(({ src }) => src === href)?.contentWindow;
      if (target) {
        timer = setTimeout(post, SEND_INTERVAL_MS);
        return;
      }
      timer = setTimeout(search, LOOKUP_INTERVAL_MS);
      lookups += 1;
      if (lookups === LOOKUPS_BEFORE_WARNING) {
        console.warn(
          '[@permitio/permit-js] Permit Elements iframe not found yet: the page has no iframe ' +
            'whose src is the elementIframeUrl of login(). The search goes on.',
        );
      }
    };
    this.deliveries.set(href, stop);
    search();
  }

  /** Stops sending a token to `address`. */
  stop({ href }: URL): void {
    this.deliveries.get(href)?.();
  }

  stopAll(): void {
    for (const stop of this.deliveries.values()) {
      stop();
    }
  }
}
