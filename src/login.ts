import {
  type Deployment,
  environmentOrigin,
  httpUrl,
  loginAddressOrigin,
  mayRefuse,
  maySucceed,
  readDeployment,
} from '#src/deployment';
import { ElementsError } from '#src/errors';
import { fieldsOf, isText } from '#src/fields';
import { askHiddenFrame, type FrameMessage } from '#src/hidden-frame';
import { LOGIN_AFTER_LOAD_MS, LOGIN_FRAME_MS } from '#src/limits';
import { type CheckedLogin, checkLogin, checkNow } from '#src/options';
import { type JsonAnswer, postJson } from '#src/request';
import type { PageState, Session } from '#src/session';
import {
  type FrontendOnlyLogin,
  LoginMethod,
  type LoginOptions,
  type PrivateBrowserLogin,
} from '#src/types';

/** What the answer to an accepted login request holds. */
interface Accepted {
  /** The address of Permit's login page, or the element token of a private browser login. */
  readonly value: string;
  readonly status: number;
}

/** What the login frame opens. */
interface LoginPage {
  readonly url: string;
  /** The only origin that may report a success. Any environment of the deployment without it. */
  readonly only?: string;
}

const REASON_LENGTH = 300;

// How Permit's reasons start. Any other reason is LOGIN_REFUSED.
const REASON_CODES = [
  ['User not found', 'USER_NOT_FOUND'],
  ['Tenant not found', 'TENANT_NOT_FOUND'],
  ['Forbidden access', 'FORBIDDEN_ACCESS'],
] as const;

const NO_ANSWER = {
  timeout: [
    'TIMEOUT',
    `The login page gave no answer within ${LOGIN_FRAME_MS / 1000} seconds. A slow page or a ` +
      'Content-Security-Policy can be the reason: see the console of the browser.',
  ],
  loaded: [
    'INVALID_RESPONSE',
    'The login page gave no answer. The login route refused the user or did not redirect to the ' +
      'redirect_url of loginAs, the login link was used or has expired, permitApiUrl and ' +
      'embedUrl do not name this deployment, or a Content-Security-Policy blocks the frame.',
  ],
  removed: ['UNSUPPORTED_ENVIRONMENT', 'The page removed the login frame before it answered.'],
} as const;

/** Only a text counts as the reason: an object or a list can repeat the request with its JWT. */
function refusedByPermit(reason: unknown, status?: number): ElementsError {
  const message = isText(reason)
    ? reason.slice(0, REASON_LENGTH)
    : 'Permit did not accept the login and gave no reason.';
  const [, code] = REASON_CODES.find(([start]) => message.startsWith(start)) ?? [];
  return new ElementsError(code ?? 'LOGIN_REFUSED', message, { status });
}

function readAccepted({ status, body }: JsonAnswer, name: string): Accepted {
  const value = fieldsOf(body)[name];
  if (isText(value)) return { value, status };
  const text = `The answer to the login request has no ${name}.`;
  throw new ElementsError('INVALID_RESPONSE', text, { status });
}

/** Asks the customer's login route with the token, the headers or neither. */
async function askLoginRoute(options: Omit<PrivateBrowserLogin, 'loginMethod'>): Promise<Accepted> {
  const { loginUrl, tenant, token } = options;
  const headers = token === undefined ? options.headers : { Authorization: `Bearer ${token}` };
  const answer = await postJson({ url: loginUrl, headers, body: { tenant } });
  const { ok, status } = answer;
  if (ok) return readAccepted(answer, 'url');
  const text = `The login route answered with status ${status}.`;
  throw new ElementsError('LOGIN_REFUSED', text, { status });
}

async function askPermit(options: FrontendOnlyLogin, deployment: Deployment): Promise<Accepted> {
  const answer = await postJson({
    url: `${deployment.apiBase}/v2/auth/${options.envId}/elements_fe_login_as`,
    body: { tenant_id: options.tenant, user_jwt: options.userJwt },
    redirect: 'error',
  });
  const { error, message, detail } = fieldsOf(answer.body);
  // Permit refuses an unknown user or tenant in a successful answer.
  if (answer.ok && !isText(error)) return readAccepted(answer, 'redirect_url');
  const reason = [error, message, detail].find((value) => isText(value));
  throw refusedByPermit(reason, answer.status);
}

/** Adds `tenant` to the query. The rest stays byte for byte: the app can have signed it. */
function withTenant(loginUrl: string, tenant: string | undefined): string {
  if (tenant === undefined) return loginUrl;
  const [address = ''] = loginUrl.split('#', 1);
  const separator = address.includes('?') ? '&' : '?';
  const fragment = loginUrl.slice(address.length);
  return `${address}${separator}tenant=${encodeURIComponent(tenant)}${fragment}`;
}

function loginPageAt(accepted: Accepted, deployment: Deployment, only?: string): LoginPage {
  const { value: url, status } = accepted;
  const origin = loginAddressOrigin(deployment, url, only);
  if (origin === undefined) {
    const text =
      'The address in the answer to the login request is not the redirect_url of loginAs, or ' +
      'permitApiUrl and embedUrl do not name this deployment.';
    throw new ElementsError('INVALID_RESPONSE', text, { status });
  }
  // Spelled out as checked: in a page, `https:host/path` would be a path on the page's origin.
  return { url: new URL(url).href, only: origin };
}

async function findLoginPage(
  options: Exclude<CheckedLogin, PrivateBrowserLogin>,
  deployment: Deployment,
): Promise<LoginPage> {
  if (options.loginMethod === LoginMethod.cookie) {
    return { url: withTenant(options.loginUrl, options.tenant) };
  }
  if (options.loginMethod === LoginMethod.frontendOnly) {
    const only = environmentOrigin(deployment, options.envId);
    return loginPageAt(await askPermit(options, deployment), deployment, only);
  }
  return loginPageAt(await askLoginRoute(options), deployment);
}

/** Permit's error page posts the reason as its address spells it. A `%` can also be just that. */
function decode(reason: string): string {
  return reason.replaceAll(/(?:%[\da-f]{2})+/giu, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });
}

/** The origin that opened the session, or why Permit refused. Undefined for any other message. */
function readAnswer(
  { origin, data }: FrameMessage,
  deployment: Deployment,
  only: string | undefined,
): string | ElementsError | undefined {
  if (!mayRefuse(deployment, origin, only)) return undefined;
  const { success, error } = fieldsOf(data);
  if (success === false) return refusedByPermit(isText(error) ? decode(error) : undefined);
  return success === true && maySucceed(deployment, origin, only) ? origin : undefined;
}

/** Gives the origin that opened the session. */
async function openLoginPage({ url, only }: LoginPage, deployment: Deployment): Promise<string> {
  const result = await askHiddenFrame({
    url,
    limitMs: LOGIN_FRAME_MS,
    afterLoadMs: LOGIN_AFTER_LOAD_MS,
    // A cookie login opens the app's own route, which gets the referrer that the page allows.
    referrerPolicy: only === undefined ? undefined : 'no-referrer',
    read: (message) => readAnswer(message, deployment, only),
  });
  if (result.kind !== 'answer') {
    const [code, text] = NO_ANSWER[result.kind];
    throw new ElementsError(code, text);
  }
  if (result.answer instanceof ElementsError) throw result.answer;
  return result.answer;
}

async function signIn(options: CheckedLogin): Promise<Session> {
  if (options.loginMethod === LoginMethod.supportsPrivateBrowser) {
    const { value: token, status } = await askLoginRoute(options);
    if (httpUrl(token) !== undefined) {
      const text = 'The login route answered an address, not the element_bearer_token of loginAs.';
      throw new ElementsError('INVALID_RESPONSE', text, { status });
    }
    return { kind: 'token', token };
  }
  const deployment = readDeployment(options);
  const origin = await openLoginPage(await findLoginPage(options, deployment), deployment);
  return { kind: 'cookie', origin };
}

/** Reads the options at the call. The rest runs inside `page.logIn`, their refusal included. */
export function login(page: PageState, options: LoginOptions): Promise<true> {
  const checked = checkNow(() => {
    const given = checkLogin(options);
    // Before it succeeds: an approve() that is called meanwhile must not go to the cloud.
    page.setDeployment(given);
    return given;
  });
  return page.logIn(async () => signIn(checked()));
}
