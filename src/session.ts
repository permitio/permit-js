import { invalid } from '#src/errors';
import { requirePage } from '#src/hidden-frame';
import type { DeploymentOptions } from '#src/types';

/** What a login opened: a cookie on the environment origin that answered, or an element token. */
export type Session =
  | { readonly kind: 'cookie'; readonly origin: string }
  | { readonly kind: 'token'; readonly token: string };

/** What the calls of one SDK instance share. */
export interface PageState {
  /**
   * Runs `signIn` after every earlier login and logout, and once no background logout can delete
   * its cookie any more. The session it gives becomes the page's session. Earlier ones on another
   * origin are ended in the background.
   */
  readonly logIn: (signIn: () => Promise<Session>) => Promise<true>;
  /**
   * Runs after every earlier login and logout, and ends the session on the origin that `readOrigin`
   * gives. When it gives none, ends each session that a login of this page opened and Permit has
   * not confirmed as ended. True when Permit confirmed all of it. False without a session to end,
   * and after a login that opened an element token, which stays valid.
   */
  readonly logOut: (readOrigin: () => string | undefined) => Promise<boolean>;
  /** The session, or undefined without one and while a login or logout runs or waits. */
  readonly session: () => Session | undefined;
  /**
   * The session that a mounted element uses. Undefined when this page has called neither login
   * nor logout: then the cookie may be there from before a reload. Throws INVALID_OPTIONS while
   * a login or logout runs or waits, and when one has left the page without a session.
   */
  readonly sessionForMount: () => Session | undefined;
  /**
   * Keeps `remove` for a mounted element. It runs once: when the result is called, or when a
   * login or logout is called.
   */
  readonly track: (remove: () => void) => () => void;
  /** The addresses that a call uses when it is given none. */
  readonly deployment: () => DeploymentOptions;
  readonly setDeployment: (given: DeploymentOptions) => void;
}

/** Runs operations one at a time, in the order of the calls. */
interface Queue {
  /** `prepare` runs right before `operation`: at the call, unless an earlier one still runs. */
  readonly run: <T>(prepare: () => void, operation: () => Promise<T>) => Promise<T>;
  readonly isBusy: () => boolean;
}

function createQueue(): Queue {
  let open = 0;
  let last: Promise<void> = Promise.resolve();
  return {
    isBusy: () => open > 0,
    run: async (prepare, operation) => {
      open += 1;
      const previous = last;
      let finish!: () => void;
      last = new Promise((resolve) => {
        finish = resolve;
      });
      try {
        // A call that waits has nothing to prepare yet: the one before it has done that.
        if (open > 1) await previous;
        prepare();
        return await operation();
      } finally {
        open -= 1;
        finish();
      }
    },
  };
}

/** The mounted elements, each with the function that removes it. */
function createElements(): { track: PageState['track']; removeAll: () => void } {
  const elements = new Set<() => void>();
  return {
    track: (remove) => {
      const unmount = () => {
        if (elements.delete(unmount)) remove();
      };
      elements.add(unmount);
      return unmount;
    },
    removeAll: () => {
      for (const unmount of elements) unmount();
    },
  };
}

/** `endSession` ends the session on an origin, and gives true when Permit confirmed it. */
export function createPageState(endSession: (origin: string) => Promise<boolean>): PageState {
  const queue = createQueue();
  const elements = createElements();
  /** Where a login opened a session that Permit has not confirmed as ended. */
  const openOrigins = new Set<string>();
  /** The origin of the last cookie login, until the next login has replaced it. */
  let lastOrigin: string | undefined;
  let backgroundLogout: Promise<unknown> = Promise.resolve();
  let hasBeenCalled = false;
  let session: Session | undefined;
  /** Whether a login of this page opened an element token, which logout() can't end. */
  let hasElementToken = false;
  let deployment: DeploymentOptions = {};

  const cleanUp = () => {
    hasBeenCalled = true;
    session = undefined;
    elements.removeAll();
  };

  const end = async (origin: string) => {
    const isEnded = await endSession(origin);
    if (isEnded) openOrigins.delete(origin);
    return isEnded;
  };

  return {
    logIn: (signIn) =>
      queue.run<true>(cleanUp, async () => {
        requirePage();
        await backgroundLogout;
        const opened = await signIn();
        const origin = opened.kind === 'cookie' ? opened.origin : undefined;
        if (lastOrigin !== undefined && lastOrigin !== origin && openOrigins.has(lastOrigin)) {
          // This login has succeeded, so its caller doesn't hear when the earlier session doesn't
          // end. Only logout() tries again: where Permit doesn't answer, each login would wait.
          backgroundLogout = end(lastOrigin).catch(() => {});
        }
        lastOrigin = origin;
        if (origin !== undefined) openOrigins.add(origin);
        session = opened;
        if (opened.kind === 'token') hasElementToken = true;
        return true;
      }),
    logOut: (readOrigin) =>
      queue.run(cleanUp, async () => {
        const origin = readOrigin();
        const origins = origin === undefined ? [...openOrigins] : [origin];
        const areEnded = await Promise.all(origins.map((open) => end(open)));
        return areEnded.length > 0 && areEnded.every(Boolean) && !hasElementToken;
      }),
    session: () => (queue.isBusy() ? undefined : session),
    sessionForMount: () => {
      if (queue.isBusy()) {
        throw invalid('mount: a login() or logout() is still running. Wait for it, then mount.');
      }
      if (session === undefined && hasBeenCalled) {
        throw invalid('mount: nobody is logged in on this page. Call login() first.');
      }
      return session;
    },
    track: elements.track,
    deployment: () => deployment,
    setDeployment: ({ permitApiUrl, embedUrl }) => {
      // Not the object itself, which can hold the credentials of a login.
      deployment = { permitApiUrl, embedUrl };
    },
  };
}
