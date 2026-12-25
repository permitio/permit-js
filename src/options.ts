import { ANY_PAGE, httpUrl, requireOneDeployment } from '#src/deployment';
import { type ElementsError, invalid } from '#src/errors';
import {
  type Given,
  optional,
  readAddress,
  readBoolean,
  readEnvId,
  readHeaders,
  readText,
  readToken,
} from '#src/option-readers';
import {
  type ApproveOptions,
  type BearerLogin,
  type CookieLogin,
  type DeploymentOptions,
  type ElementOptions,
  type FrontendOnlyLogin,
  type HeaderLogin,
  LoginMethod,
  type LogoutOptions,
  type PrivateBrowserLogin,
} from '#src/types';

/** Login options whose `loginMethod` is always there. */
export type CheckedLogin =
  | (CookieLogin & { readonly loginMethod: typeof LoginMethod.cookie })
  | BearerLogin
  | HeaderLogin
  | FrontendOnlyLogin
  | PrivateBrowserLogin;

// What to do instead, and the entry of MIGRATION.md.
const CLAIM_REMOVED = "Set the claim in the environment's JWKS settings, see A8";
const REMOVED_FROM_LOGIN = {
  elementIframeUrl: 'Show the element with mount(), see A6',
  trustedOrigins: 'Use embedUrl, see A7',
  userKeyClaim: CLAIM_REMOVED,
};
const REMOVED_FROM_APPROVE = {
  attributes: "Set the user's attributes from your backend, see A8",
  user_key_claim: CLAIM_REMOVED,
};

function removed(name: string, instead: string): ElementsError {
  return invalid(`${name} was removed in 1.0. ${instead} in MIGRATION.md.`);
}

function readOptions(options: unknown, removedOptions: Readonly<Record<string, string>>): Given {
  if (typeof options !== 'object' || options === null) {
    throw invalid('The options must be an object.');
  }
  // Not a copy, which would leave out what the object inherits, such as the getters of a class.
  const given = options as Given;
  for (const [name, instead] of Object.entries(removedOptions)) {
    if (given[name] !== undefined) throw removed(name, instead);
  }
  return given;
}

/**
 * Gives `known`, which has a key for each option of `call`. Throws when `given` has another one, so
 * that a misspelled option is noticed.
 */
function withoutOthers<T extends object>(given: Given, known: T, call: string): T {
  const other = Object.keys(given).find(
    (name) => given[name] !== undefined && !Object.hasOwn(known, name),
  );
  if (other !== undefined) throw invalid(`${other} is not an option of ${call}.`);
  return known;
}

function readAddresses(given: Given): DeploymentOptions {
  return {
    permitApiUrl: optional(given, 'permitApiUrl', readAddress),
    embedUrl: optional(given, 'embedUrl', readAddress),
  };
}

/** The customer's login route and the tenant that it gets. */
function readRoute(given: Given): { loginUrl: string; tenant: string | undefined } {
  const loginUrl = readText(given, 'loginUrl');
  const url = httpUrl(loginUrl, ANY_PAGE);
  // Browsers refuse a request to an address with a password.
  if (url === undefined || url.username !== '' || url.password !== '') {
    throw invalid('loginUrl must be an http(s) URL or a path on your site, without a password.');
  }
  return { loginUrl, tenant: optional(given, 'tenant', readText) };
}

function readLogin(given: Given): CheckedLogin {
  const { loginMethod = LoginMethod.cookie } = given;
  if (loginMethod === LoginMethod.cookie) {
    return { loginMethod, ...readRoute(given), ...readAddresses(given) };
  }
  if (loginMethod === LoginMethod.bearer) {
    return { loginMethod, ...readRoute(given), ...readAddresses(given), token: readToken(given) };
  }
  if (loginMethod === LoginMethod.header) {
    const headers = readHeaders(given);
    return { loginMethod, ...readRoute(given), ...readAddresses(given), headers };
  }
  if (loginMethod === LoginMethod.frontendOnly) {
    const userJwt = readText(given, 'userJwt');
    const tenant = readText(given, 'tenant');
    return { loginMethod, userJwt, envId: readEnvId(given), tenant, ...readAddresses(given) };
  }
  if (loginMethod === LoginMethod.supportsPrivateBrowser) {
    const token = optional(given, 'token', readToken);
    const headers = optional(given, 'headers', readHeaders);
    return { loginMethod, ...readRoute(given), ...readAddresses(given), token, headers };
  }
  throw invalid(`loginMethod must be one of: ${Object.keys(LoginMethod).join(', ')}.`);
}

/** Refuses what each option alone can't show. */
function requireNoConflict(login: CheckedLogin): void {
  const { loginMethod } = login;
  if (loginMethod === LoginMethod.supportsPrivateBrowser && login.token && login.headers) {
    throw invalid('A login takes token or headers, not both.');
  }
  // The two could name different tenants.
  if (
    loginMethod === LoginMethod.cookie &&
    login.tenant !== undefined &&
    httpUrl(login.loginUrl, ANY_PAGE)?.searchParams.has('tenant')
  ) {
    throw invalid('loginUrl has a tenant parameter already. Leave out one of the two tenants.');
  }
  requireOneDeployment(login);
}

// Each check gives a copy with `envId` as 32 lower-case hex digits, and throws INVALID_OPTIONS for
// an option that is missing, malformed, removed or unknown to the call.

export function checkLogin(options: unknown): CheckedLogin {
  const given = readOptions(options, REMOVED_FROM_LOGIN);
  const login = readLogin(given);
  // First, because a misspelled address leaves the other one alone, which is a conflict too.
  withoutOthers(given, login, `a ${login.loginMethod} login`);
  requireNoConflict(login);
  return login;
}

export function checkLogout(options: unknown): LogoutOptions {
  if (options === undefined) return {};
  if (typeof options === 'string' || options instanceof URL) {
    throw removed('logout(url)', 'Use logout({ envId }), see A5');
  }
  const given = readOptions(options, {});
  const known = { envId: optional(given, 'envId', readEnvId), ...readAddresses(given) };
  return withoutOthers(given, known, 'logout()');
}

export function checkApprove(options: unknown): ApproveOptions {
  const given = readOptions(options, REMOVED_FROM_APPROVE);
  const inviteCode = readText(given, 'inviteCode');
  // As a part of the address they would lead to another one.
  if (inviteCode === '.' || inviteCode === '..') throw invalid('inviteCode is no invite code.');
  const known = {
    inviteCode,
    email: readText(given, 'email'),
    token: readToken(given),
    envId: readEnvId(given),
    ...readAddresses(given),
  };
  return withoutOthers(given, known, 'approve()');
}

/**
 * Runs `check` now, because the app can change the options while a login or logout waits. The
 * result gives what `check` gave, or throws what it threw.
 */
export function checkNow<T>(check: () => T): () => T {
  try {
    const checked = check();
    return () => checked;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

/** For mount() and elementUrl(). */
export function checkElement(options: unknown): ElementOptions {
  const given = readOptions(options, {});
  const element = readText(given, 'element');
  if (!/^[\w-]+$/u.test(element)) {
    throw invalid("element must be the element's key or id: letters, digits, _ and -.");
  }
  const known = {
    element,
    envId: readEnvId(given),
    darkMode: optional(given, 'darkMode', readBoolean),
    tenantKey: optional(given, 'tenantKey', readText),
    resourceKey: optional(given, 'resourceKey', readText),
    resourceInstanceKey: optional(given, 'resourceInstanceKey', readText),
    ...readAddresses(given),
  };
  return withoutOthers(given, known, 'an element');
}
