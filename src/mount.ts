import { environmentOf, readDeployment } from '#src/deployment';
import { elementAddress } from '#src/element-url';
import { invalid } from '#src/errors';
import { fieldsOf } from '#src/fields';
import { listen, requirePage } from '#src/hidden-frame';
import { TOKEN_SEND_EVERY_MS, TOKEN_SEND_FOR_MS } from '#src/limits';
import { checkElement } from '#src/options';
import type { PageState, Session } from '#src/session';
import type { ElementOptions, MountedElement } from '#src/types';

/**
 * Posts the token to `element`, the window that `iframe` has now, until it confirms, the time is up
 * or the result is called.
 */
function sendToken(
  iframe: HTMLIFrameElement,
  element: Window,
  origin: string,
  permitToken: string,
): () => void {
  const send = () => element.postMessage({ type: 'permitToken', permitToken }, origin);
  const stop = () => {
    clearTimeout(limit);
    clearInterval(repeat);
    stopListening();
  };
  const limit = setTimeout(() => {
    stop();
    // The page can take the iframe away without unmount(). Then nobody is there to confirm.
    if (iframe.contentWindow !== element) return;
    console.error(
      `Permit Elements: an element on ${origin} did not confirm its token in time. Check that ` +
        'the element loads, and that your login route answers the element_bearer_token of loginAs.',
    );
  }, TOKEN_SEND_FOR_MS);
  const repeat = setInterval(send, TOKEN_SEND_EVERY_MS);
  const stopListening = listen(
    () => element,
    (message) => {
      if (message.origin !== origin) return;
      if (fieldsOf(message.data)['type'] === 'permitTokenReceived') stop();
    },
  );
  send();
  return stop;
}

/** Sends the token after each load, as a reload or a move in the page makes the element lose it. */
function handOver(iframe: HTMLIFrameElement, origin: string, token: string): () => void {
  let stopSending: (() => void) | undefined;
  const onLoad = () => {
    stopSending?.();
    if (iframe.contentWindow !== null) {
      stopSending = sendToken(iframe, iframe.contentWindow, origin, token);
    }
  };
  iframe.addEventListener('load', onLoad);
  return () => {
    // The page can keep the iframe and add it again.
    iframe.removeEventListener('load', onLoad);
    stopSending?.();
  };
}

function createIframe(): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.title = 'Permit Elements';
  iframe.width = '100%';
  iframe.height = '100%';
  iframe.style.border = 'none';
  // Without the gap under an inline iframe, which makes a container of the same height scroll.
  iframe.style.display = 'block';
  return iframe;
}

function requireSameEnvironment(session: Session | undefined, envId: string): void {
  const loggedInTo = session?.kind === 'cookie' ? environmentOf(session.origin) : undefined;
  if (loggedInTo !== undefined && loggedInTo !== envId) {
    throw invalid('envId is not the environment that the user is logged in to.');
  }
}

/** The token is for the deployment that its login named, which is the page's until the next one. */
function requireSameDeployment(page: PageState, address: URL): void {
  if (address.origin !== readDeployment(page.deployment()).embedOrigin) {
    throw invalid(
      'embedUrl is not that of the login. Pass permitApiUrl and embedUrl to login() too, see C3 ' +
        'in MIGRATION.md.',
    );
  }
}

export function mount(
  page: PageState,
  container: HTMLElement,
  options: ElementOptions,
): MountedElement {
  requirePage();
  if (!(container instanceof HTMLElement)) {
    throw invalid('container must be an HTML element of this page.');
  }
  const element = checkElement(options);
  const session = page.sessionForMount();
  requireSameEnvironment(session, element.envId);
  const address = elementAddress(page, element);
  const iframe = createIframe();
  let stopHandOver: (() => void) | undefined;
  if (session?.kind === 'token') {
    requireSameDeployment(page, address);
    address.searchParams.set('elementsToken', 'true');
    stopHandOver = handOver(iframe, address.origin, session.token);
  }
  iframe.src = address.href;
  container.append(iframe);
  const unmount = page.track(() => {
    stopHandOver?.();
    iframe.remove();
  });
  return { iframe, unmount };
}
