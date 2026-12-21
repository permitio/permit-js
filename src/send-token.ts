const MAX_ATTEMPTS = 20;
const LOOKUP_INTERVAL_MS = 1200;
const SEND_INTERVAL_MS = 400;

/** Send a token only to the configured element frame, until it confirms delivery. */
export function sendTokenToIframe(token: string, elementIframeUrl: string): void {
  const url = new URL(elementIframeUrl, document.baseURI);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('elementIframeUrl must be an http(s) URL');
  }

  let attempts = 0;
  function locateFrame(): void {
    const frame = [...document.querySelectorAll('iframe')].find(
      (candidate) => candidate.src === url.href,
    );
    const target = frame?.contentWindow;
    if (!target) {
      attempts += 1;
      if (attempts < MAX_ATTEMPTS) {
        setTimeout(locateFrame, LOOKUP_INTERVAL_MS);
      } else {
        console.error('Permit Elements iframe not found');
      }
      return;
    }

    attempts = 0;
    const stop = () => {
      clearInterval(interval);
      window.removeEventListener('message', confirmDelivery);
    };
    const confirmDelivery = (event: MessageEvent) => {
      if (
        event.source === target &&
        event.origin === url.origin &&
        event.data?.type === 'permitTokenReceived'
      ) {
        stop();
      }
    };
    window.addEventListener('message', confirmDelivery);
    const interval = setInterval(() => {
      target.postMessage({ type: 'permitToken', permitToken: token }, url.origin);
      attempts += 1;
      if (attempts >= MAX_ATTEMPTS) {
        stop();
        console.error('Permit Elements iframe did not confirm token delivery');
      }
    }, SEND_INTERVAL_MS);
  }
  locateFrame();
}
