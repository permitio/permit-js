import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createPageState, type PageState, type Session } from '#src/session';
import { ENV_ORIGIN, OTHER_ENV_ORIGIN, settle, usePage } from '#test/support/page';

const COOKIE: Session = { kind: 'cookie', origin: ENV_ORIGIN };
const OTHER_COOKIE: Session = { kind: 'cookie', origin: OTHER_ENV_ORIGIN };
const TOKEN: Session = { kind: 'token', token: 'TOKEN' };

const endSession = vi.fn<(origin: string) => Promise<boolean>>();
let page: PageState;

function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function logIn(session: Session): Promise<true> {
  return page.logIn(async () => session);
}

function logOut(): Promise<boolean> {
  return page.logOut(() => {});
}

const code = 'INVALID_OPTIONS';
const stillRunning = expect.objectContaining({ code, message: expect.stringContaining('Wait') });
const notLoggedIn = expect.objectContaining({ code, message: expect.stringContaining('login()') });

describe('in a page', () => {
  usePage();
  beforeEach(() => {
    endSession.mockReset().mockResolvedValue(true);
    page = createPageState(endSession);
  });

  test('a login gives the page its session', async () => {
    await expect(logIn(OTHER_COOKIE)).resolves.toBe(true);

    expect(page.session()).toEqual(OTHER_COOKIE);
    expect(page.sessionForMount()).toEqual(OTHER_COOKIE);
  });

  test('the page keeps the addresses of a login, and no other option', () => {
    const options = { embedUrl: 'https://embed.example.com', token: 'CREDENTIAL' };
    page.setDeployment(options);

    expect(page.deployment()).toStrictEqual({
      permitApiUrl: undefined,
      embedUrl: 'https://embed.example.com',
    });
  });

  test('after an element token no logout is confirmed, not even after a cookie login', async () => {
    const logOutOf = (origin: string) => page.logOut(() => origin);
    await logIn(TOKEN);
    await expect(logOutOf(ENV_ORIGIN)).resolves.toBe(false);
    await expect(logOutOf(ENV_ORIGIN)).resolves.toBe(false);
    expect(endSession).toHaveBeenCalledTimes(2);

    await expect(page.logIn(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    await expect(logOutOf(ENV_ORIGIN)).resolves.toBe(false);

    await logIn(COOKIE);
    await expect(logOut()).resolves.toBe(false);
    expect(endSession).toHaveBeenCalledTimes(4);
  });

  test('a failed login rejects with its error and leaves no session', async () => {
    await logIn(OTHER_COOKIE);
    const failure = new Error('refused');

    await expect(page.logIn(() => Promise.reject(failure))).rejects.toBe(failure);
    expect(page.session()).toBeUndefined();
    expect(page.sessionForMount).toThrow(notLoggedIn);
    await expect(logIn(COOKIE)).resolves.toBe(true);
  });

  test('a login or logout that throws rejects, and does not hold the next one', async () => {
    const failure = new Error('invalid');
    const fail = () => {
      throw failure;
    };

    await expect(page.logIn(fail)).rejects.toBe(failure);
    await expect(page.logOut(fail)).rejects.toBe(failure);
    await expect(logIn(COOKIE)).resolves.toBe(true);
  });

  test('logins and logouts run one at a time, in the order of the calls', async () => {
    const events: string[] = [];
    const answers = [later<Session>(), later<Session>()] as const;
    const signIn = (name: string, answer: Promise<Session>) =>
      page.logIn(async () => {
        events.push(`${name} starts`);
        return answer;
      });
    endSession.mockImplementation(async (origin) => {
      events.push(`logout of ${origin}`);
      return true;
    });

    const first = signIn('first', answers[0].promise);
    const loggedOut = logOut();
    const second = signIn('second', answers[1].promise);
    await settle();
    expect(events).toEqual(['first starts']);
    answers[0].resolve(COOKIE);
    await settle();
    expect(events).toEqual(['first starts', `logout of ${ENV_ORIGIN}`, 'second starts']);
    answers[1].resolve(TOKEN);

    await expect(Promise.all([first, loggedOut, second])).resolves.toEqual([true, true, true]);
    expect(page.session()).toEqual(TOKEN);
  });

  test('no element mounts while a login or logout runs or waits', async () => {
    const answer = later<Session>();
    const login = page.logIn(() => answer.promise);
    expect(page.sessionForMount).toThrow(stillRunning);
    const logout = logOut();
    answer.resolve(COOKIE);
    await login;
    expect(page.sessionForMount).toThrow(stillRunning);
    await logout;
    expect(page.sessionForMount).toThrow(notLoggedIn);
  });

  test('a login that a logout waits for never shows its session', async () => {
    endSession.mockReturnValue(new Promise(() => {}));
    void logIn(COOKIE);
    void logOut();

    for (let turn = 0; turn < 50; turn += 1) {
      expect(page.session()).toBeUndefined();
      // oxlint-disable-next-line no-await-in-loop -- Looks after every single step.
      await Promise.resolve();
    }
    expect(endSession).toHaveBeenCalledOnce();
  });

  test('the session is there when the caller of login() goes on', async () => {
    await expect(logIn(COOKIE).then(() => page.session())).resolves.toEqual(COOKIE);
  });

  test('before any login or logout an element mounts without a session', () => {
    expect(page.sessionForMount()).toBeUndefined();
  });

  test('after a logout, or one with nothing to end, no element mounts', async () => {
    await expect(logOut()).resolves.toBe(false);

    expect(endSession).not.toHaveBeenCalled();
    expect(page.sessionForMount).toThrow(notLoggedIn);
  });

  test.each([
    ['login', () => logIn(COOKIE)],
    ['login that fails', () => page.logIn(() => Promise.reject(new Error('refused')))],
    ['logout', () => logOut()],
  ])('a call of %s removes every mounted element at once', async (_name, call) => {
    await logIn(COOKIE);
    const removers = [vi.fn(), vi.fn()];
    for (const remove of removers) page.track(remove);

    const called = call().catch(() => {});
    for (const remove of removers) expect(remove).toHaveBeenCalledOnce();
    await called;
    for (const remove of removers) expect(remove).toHaveBeenCalledOnce();
  });

  test('a waiting login or logout cleans up when its turn comes', async () => {
    const answer = later<Session>();
    const first = page.logIn(() => answer.promise);
    const remove = vi.fn();
    const second = page.logOut(() => {
      expect(remove).toHaveBeenCalledOnce();
    });
    page.track(remove);
    expect(remove).not.toHaveBeenCalled();
    answer.resolve(COOKIE);

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
  });

  test('an element that was unmounted is removed once', async () => {
    const remove = vi.fn();
    const unmount = page.track(remove);

    unmount();
    unmount();
    await logOut();
    expect(remove).toHaveBeenCalledOnce();
  });

  test('a logout ends the last session until Permit confirms it', async () => {
    await logIn(COOKIE);
    endSession.mockResolvedValueOnce(false);

    await expect(logOut()).resolves.toBe(false);
    await expect(logOut()).resolves.toBe(true);
    await expect(logOut()).resolves.toBe(false);
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN], [ENV_ORIGIN]]);
  });

  test('a logout of another environment leaves the last session to the next logout', async () => {
    await logIn(COOKIE);

    await expect(page.logOut(() => OTHER_ENV_ORIGIN)).resolves.toBe(true);
    await expect(logOut()).resolves.toBe(true);
    expect(endSession.mock.calls).toEqual([[OTHER_ENV_ORIGIN], [ENV_ORIGIN]]);
  });

  test('a logout after a failed login ends the session before it', async () => {
    await logIn(COOKIE);
    await expect(page.logIn(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');

    await expect(logOut()).resolves.toBe(true);
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN]]);
  });

  test('a token session has no origin to end', async () => {
    await logIn(TOKEN);

    await expect(logOut()).resolves.toBe(false);
    expect(endSession).not.toHaveBeenCalled();
  });

  test('a new session on the same origin ends nothing', async () => {
    await logIn(COOKIE);
    await logIn(COOKIE);

    expect(endSession).not.toHaveBeenCalled();
  });

  test.each([
    ['on another origin', OTHER_COOKIE],
    ['with a token', TOKEN],
  ])('a new session %s ends the old one without waiting for it', async (_name, opened) => {
    endSession.mockReturnValue(new Promise(() => {}));
    await logIn(COOKIE);

    await expect(logIn(opened)).resolves.toBe(true);
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN]]);
    expect(page.session()).toEqual(opened);
  });

  test.each([
    ['on another origin', OTHER_COOKIE, true],
    ['with a token', TOKEN, false],
  ])(
    'a logout after a session %s ends the old one too, until Permit confirms it',
    async (_name, opened, isConfirmed) => {
      await logIn(COOKIE);
      endSession.mockResolvedValue(false);
      await logIn(opened);
      await settle();
      await expect(logOut()).resolves.toBe(false);

      endSession.mockReset().mockResolvedValue(true);
      await expect(logOut()).resolves.toBe(isConfirmed);
      expect(endSession).toHaveBeenCalledWith(ENV_ORIGIN);

      endSession.mockClear();
      await expect(logOut()).resolves.toBe(false);
      expect(endSession).not.toHaveBeenCalled();
    },
  );

  test('a logout is not confirmed when one of its sessions did not end', async () => {
    await logIn(COOKIE);
    endSession.mockResolvedValue(false);
    await logIn(OTHER_COOKIE);
    await settle();

    endSession.mockImplementation(async (origin) => origin === OTHER_ENV_ORIGIN);
    await expect(logOut()).resolves.toBe(false);
  });

  test('a login tries to end an earlier session once, and a logout tries again', async () => {
    endSession.mockResolvedValue(false);
    await logIn(COOKIE);
    await logIn(OTHER_COOKIE);
    await logIn(OTHER_COOKIE);
    await logIn(OTHER_COOKIE);
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN]]);

    endSession.mockClear();
    await expect(logOut()).resolves.toBe(false);
    expect(endSession.mock.calls).toEqual([[ENV_ORIGIN], [OTHER_ENV_ORIGIN]]);
  });

  test('a login waits for the background logout, and a logout does not', async () => {
    const ending = later<boolean>();
    endSession.mockReturnValueOnce(ending.promise);
    await logIn(COOKIE);
    await logIn(OTHER_COOKIE);

    await expect(logOut()).resolves.toBe(true);
    const signIn = vi.fn(async () => COOKIE);
    const login = page.logIn(signIn);
    await settle();
    expect(signIn).not.toHaveBeenCalled();
    ending.resolve(true);
    await expect(login).resolves.toBe(true);
  });

  test('a background logout that fails does not fail the login after it', async () => {
    endSession.mockRejectedValueOnce(new Error('no frame'));
    await logIn(COOKIE);
    await logIn(OTHER_COOKIE);

    await expect(logIn(OTHER_COOKIE)).resolves.toBe(true);
  });
});

test('without a page a login sends nothing', async () => {
  const signIn = vi.fn(async () => COOKIE);

  await expect(createPageState(endSession).logIn(signIn)).rejects.toMatchObject({
    code: 'UNSUPPORTED_ENVIRONMENT',
  });
  expect(signIn).not.toHaveBeenCalled();
});
