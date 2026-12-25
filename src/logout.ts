import { namedOrigin } from '#src/deployment';
import { fieldsOf } from '#src/fields';
import { askHiddenFrame } from '#src/hidden-frame';
import { LOGOUT_AFTER_LOAD_MS, LOGOUT_MS } from '#src/limits';
import { checkLogout, checkNow } from '#src/options';
import type { PageState } from '#src/session';
import type { LogoutOptions } from '#src/types';

export async function logout(page: PageState, options?: LogoutOptions): Promise<boolean> {
  const given = checkNow(() => {
    const { envId, ...addresses } = checkLogout(options);
    return envId === undefined
      ? undefined
      : namedOrigin({ envId, ...addresses }, page.deployment());
  });
  return page.logOut(given);
}

/**
 * Opens the logout address of an environment origin in a hidden frame. True when Permit
 * confirmed that the session ended: with the message, or with an empty answer, which it gives
 * only then.
 */
export async function endSession(origin: string): Promise<boolean> {
  const result = await askHiddenFrame({
    // Asks for a page that posts the message. A Permit without that page ignores the query.
    url: `${origin}/v2/auth/logout?notify=1`,
    ifEmpty: { answer: true, pageUrl: `${origin}/v2/healthy` },
    limitMs: LOGOUT_MS,
    afterLoadMs: LOGOUT_AFTER_LOAD_MS,
    referrerPolicy: 'no-referrer',
    read: ({ origin: sender, data }) =>
      sender === origin && fieldsOf(data)['message_type'] === 'logged_out' ? true : undefined,
  });
  return result.kind === 'answer' && result.answer;
}
