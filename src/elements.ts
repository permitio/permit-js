import { postJson, REQUEST_MS, RequestTimeoutError } from '#src/post-json';
import { type ApproveInterface, type LoginInterface, LoginMethod } from '#src/types';
import { ElementTokens } from '#src/send-token';
import { warnOnce } from '#src/warn-once';

// The embed origins Permit SaaS serves Elements from.
// oxlint-disable-next-line typescript/no-inferrable-types -- Required for isolated declarations.
export const PERMIT_URL: RegExp = /^https:\/\/([a-z0-9]{32}\.)?embed(\.api)?(\.stg)?\.permit\.io$/u;
const PERMIT_API_URL = 'https://api.permit.io';
const PERMIT_STG_API_URL = 'https://api.stg.permit.io';
// How long the login iframe may take to answer: every redirect and the login page are in it.
const LOGIN_FRAME_MS = 10_000;
// How long it may still take once a page has loaded in it. Permit's login page answers while it
// loads, so without an answer it was another page, which may still lead to the login page.
const AFTER_LOAD_MS = 3000;
// How long logout() waits for its iframe before it resolves.
const LOGOUT_WAIT_MS = 10_000;
// How long the body of an error answer may take: the call has already failed, so it does not
// wait out the request's own limit. A body still unread then is cancelled: the request is
// aborted, closing its connection.
const ERROR_BODY_READ_MS = 2000;
// How much of Permit's reason the error of a refused login shows.
const LOGIN_REASON_LENGTH = 300;
const ENV_ID = /^[0-9a-f]{32}$/u;

/** An environment id as the embed host spells it (32 hex digits), or undefined. */
function envIdHex(envId: unknown): string | undefined {
  const hex = String(envId ?? '')
    .replaceAll('-', '')
    .toLowerCase();
  return ENV_ID.test(hex) ? hex : undefined;
}

// An IPv4 or bracketed IPv6 host.
const IP_HOST = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/iu;

/** `permitApiUrl` parsed, if it is an http or https URL; otherwise undefined. */
function apiUrl(permitApiUrl: string): URL | undefined {
  try {
    const api = new URL(permitApiUrl);
    return api.protocol === 'https:' || api.protocol === 'http:' ? api : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `address` as this page resolves it; throws unless that is an http(s) URL. Another object than a
 * URL is refused too: it would become a path, e.g. the event when logout() is a click handler.
 */
function pageUrl(address: unknown, name: string): URL {
  const { baseURI } = document;
  let url: URL | undefined;
  if (typeof address === 'string' || address instanceof URL) {
    try {
      url = new URL(address, baseURI);
    } catch {
      // Not a URL: refused below.
    }
  }
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') {
    throw new Error(`${name} must be an http(s) URL`);
  }
  return url;
}

/** A `trustedOrigins` entry as `event.origin` spells it; throws unless it is an http(s) URL. */
function trustedOrigin(entry: string): string {
  const url = apiUrl(entry);
  if (url === undefined) {
    throw new Error(`login: trustedOrigins entry ${entry} must be an http(s) URL`);
  }
  return url.origin;
}

/**
 * `permitApiUrl` without one trailing `/`, if it is a path on the page's own origin (e.g.
 * `/permit-api`, or `/` for the page's root), which a frontendOnly login's request
 * resolves against the page; otherwise undefined. It names no deployment, so login success
 * answers are then taken from Permit SaaS origins only. The URL checked is the one
 * requested, since a path such as `//` followed by `/v2/auth/...` would leave the page's
 * origin, and one with a query or fragment would take `/v2/auth/...` into it.
 */
function pagePath(permitApiUrl: string): string | undefined {
  if (typeof permitApiUrl !== 'string' || !permitApiUrl.startsWith('/')) {
    return undefined;
  }
  const path = permitApiUrl.endsWith('/') ? permitApiUrl.slice(0, -1) : permitApiUrl;
  // Against two bases, since a value that names a host could match one of them.
  const staysOn = (base: string) => {
    const { origin, search, hash } = new URL(`${path}/v2/auth/`, base);
    return origin === base && search === '' && hash === '';
  };
  try {
    return staysOn('https://a.invalid') && staysOn('https://b.invalid') ? path : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the path of a login's request to `permitApiUrl` is added to: the URL, or the path on the
 * page's origin, without one trailing `/`. Undefined when it is neither, or has a query or
 * fragment.
 */
function apiBase(permitApiUrl: string): string | undefined {
  const path = pagePath(permitApiUrl);
  if (path !== undefined) {
    return path;
  }
  const api = apiUrl(permitApiUrl);
  if (api === undefined || api.search !== '' || api.hash !== '') {
    return undefined;
  }
  return api.origin + api.pathname.replace(/\/$/u, '');
}

/**
 * `loginUrl` with `tenant` as the last value of its query, before a fragment. The rest stays as
 * the app wrote it: parsing and writing the query again would change one that the app signed.
 */
function withTenant(loginUrl: string, tenant: string): string {
  const hash = loginUrl.indexOf('#');
  const end = hash === -1 ? loginUrl.length : hash;
  const address = loginUrl.slice(0, end);
  const separator = address.includes('?') ? '&' : '?';
  return `${address}${separator}tenant=${encodeURIComponent(tenant)}${loginUrl.slice(end)}`;
}

/** A deployment reached on localhost or by IP address serves Elements from its API origin. */
function servesEmbedFromApiOrigin(api: URL): boolean {
  return api.hostname === 'localhost' || IP_HOST.test(api.hostname);
}

/**
 * Where the deployment `permitApiUrl` names serves Elements for an environment:
 * `<scheme>://<env id>.embed.<its host>`, or its own origin on localhost or an IP address.
 * Undefined for an invalid env id, or for a URL that is not http or https.
 */
function embedOriginFor(permitApiUrl: string, envId: unknown): string | undefined {
  const hex = envIdHex(envId);
  const api = apiUrl(permitApiUrl);
  if (hex === undefined || api === undefined) {
    return undefined;
  }
  return servesEmbedFromApiOrigin(api) ? api.origin : `${api.protocol}//${hex}.embed.${api.host}`;
}

/**
 * Whether `origin` serves Permit Elements: a Permit SaaS embed origin, the embed origin of
 * an environment on the deployment `permitApiUrl` names, or one of `trustedOrigins`.
 */
export function isPermitEmbedOrigin(
  origin: string,
  permitApiUrl: string = PERMIT_API_URL,
  trustedOrigins: readonly string[] = [],
): boolean {
  return (
    PERMIT_URL.test(origin) ||
    trustedOrigins.includes(origin) ||
    isDeploymentEmbedOrigin(origin, permitApiUrl)
  );
}

/** Whether `origin` serves Elements for the deployment named by `permitApiUrl`. */
function isDeploymentEmbedOrigin(origin: string, permitApiUrl: string): boolean {
  const api = apiUrl(permitApiUrl);
  if (api === undefined) {
    return false;
  }
  if (servesEmbedFromApiOrigin(api)) {
    return origin === api.origin;
  }
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return false;
  }
  const [envId] = from.hostname.split('.');
  return envIdHex(envId) === envId && from.origin === embedOriginFor(permitApiUrl, envId);
}

// The login iframe's error page sends the error URL-encoded; a malformed one is passed on as it is.
function loginError(error: unknown): string {
  if (typeof error !== 'string') {
    return 'Permit Elements login failed';
  }
  try {
    return decodeURIComponent(error);
  } catch {
    return error;
  }
}

// A reason as ApproveError's message shows it: a string as is, a list's non-empty string `msg`s
// (a 422's validation errors) joined with '; ', anything else as JSON.
function reasonText(detail: unknown): string {
  if (typeof detail === 'string') {
    return detail;
  }
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((entry) => (typeof entry === 'object' && entry !== null ? entry.msg : undefined))
      .filter((msg): msg is string => typeof msg === 'string' && msg !== '');
    if (msgs.length > 0) {
      return msgs.join('; ');
    }
  }
  return JSON.stringify(detail);
}

function approveErrorMessage(status?: number, detail?: unknown): string {
  let message = 'Error while trying to approve invite';
  if (status !== undefined) {
    message += ` (${status})`;
  }
  if (detail === undefined || detail === null || detail === '') {
    return message;
  }
  try {
    return `${message}: ${reasonText(detail)}`;
  } catch {
    // A detail JSON.stringify throws on (nested deeper than its stack allows, or a BigInt given
    // to the constructor) is left out.
    return message;
  }
}

/**
 * approve() failed after its arguments were accepted (an envId, permitApiUrl or inviteCode it
 * cannot use is refused first, with a plain Error). Where two copies of this SDK may share a
 * page, match on `name`, which is 'ApproveError', rather than with instanceof; in TypeScript,
 * cast to read `status` and `detail`:
 *
 * ```ts
 * } catch (e) {
 *   if (e instanceof Error && e.name === 'ApproveError') {
 *     const { status, detail } = e as ApproveError;
 *   }
 * }
 * ```
 *
 * When an error status came back, `status` is that status and `detail` the reason in its JSON
 * body: the body's `detail` when it has that key (any JSON value, kept as is), else its
 * `message` when that is a string. The message repeats a reason it can render (not a null or
 * empty one): a string as is, a list's non-empty string `msg`s (a 422's validation errors)
 * joined with '; ', anything else as JSON. It can include the request's and the invite's email,
 * and a 422's message can repeat a submitted value.
 *
 * `status` undefined means approve() got no usable answer: a network failure, a timeout, an
 * abort, a success answer whose body is not JSON, or a request that could not be built (a token
 * with a character a header cannot carry, attributes JSON cannot encode). Only that last one is
 * certain not to have reached the backend: any other failure, a 5xx from a gateway included,
 * may come after the invite was approved.
 */
export class ApproveError extends Error {
  constructor(
    readonly status?: number,
    readonly detail?: unknown,
  ) {
    super(approveErrorMessage(status, detail));
    this.name = 'ApproveError';
  }
}

// The JSON object in an error answer's body. It is empty when the body holds none or is not read
// within ERROR_BODY_READ_MS, and then `abort`, the request's, is aborted.
async function errorBody(
  response: Response,
  abort: AbortController,
): Promise<Record<string, unknown>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(undefined);
    }, ERROR_BODY_READ_MS);
  });
  let body: unknown;
  try {
    body = await Promise.race([response.json(), stalled]);
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
}

// ApproveError's `detail`, from the body of an error answer; undefined when it names no reason.
function approveReason(body: Record<string, unknown>): unknown {
  if ('detail' in body) {
    return body['detail'];
  }
  return typeof body['message'] === 'string' ? body['message'] : undefined;
}

// Why Permit refused a login, from the body of its answer. Only a text is meant for a person.
function loginReason(body: Record<string, unknown>): string | undefined {
  return [body['error'], body['message'], body['detail']]
    .find((value): value is string => typeof value === 'string' && value !== '')
    ?.slice(0, LOGIN_REASON_LENGTH);
}

// The warning for the user key claim, which login() and approve() spell differently.
function claimDeprecation(name: 'userKeyClaim' | 'user_key_claim'): string {
  return (
    `${name} is deprecated and will be removed in 1.0: Permit reads the claim from the ` +
    "environment's JWKS settings. Delete the option."
  );
}

export class PermitElements {
  isConnected = false;
  me?: any;
  isDev = false;
  // The API URL of the deployment that answered the last successful login, so logout() and
  // approve() reach it.
  permitApiUrl: string = PERMIT_API_URL;
  // The origin that answered the last successful login: it holds the session logout() ends.
  private sessionOrigin: string | undefined;
  // The login or logout still running, if any: each call waits for the one before it.
  private pending: Promise<void> | undefined;
  private readonly elementTokens = new ElementTokens();
  // How many calls of logout() wait for a login or logout called before them.
  private waitingLogouts = 0;
  private async loginWithAjax({
    loginUrl,
    loginMethod,
    tenant,
    token,
    headers,
    userJwt,
    userKeyClaim,
  }: LoginInterface & { loginUrl: string }): Promise<string> {
    // Each request owns its credentials, including when the same page switches users.
    let requestHeaders: Record<string, string> = {};
    if (loginMethod === LoginMethod.bearer) {
      if (token === undefined) {
        throw new Error('When using bearer login, token must be defined');
      }
      requestHeaders = { Authorization: `Bearer ${token}` };
    } else if (loginMethod === LoginMethod.header) {
      if (headers === undefined) {
        throw new Error('When using header login, headers must be defined');
      }
      // JavaScript callers can pass null, for no headers of their own.
      requestHeaders = headers ?? {};
    } else if (loginMethod === LoginMethod.supportsPrivateBrowser) {
      requestHeaders = headers ?? (token ? { Authorization: `Bearer ${token}` } : {});
    }

    const frontendOnly = loginMethod === LoginMethod.frontendOnly;
    if (frontendOnly && tenant === undefined) {
      throw new Error('When using frontendOnly login, tenant must be defined');
    }
    const json = frontendOnly
      ? { tenant_id: tenant, user_jwt: userJwt, user_key_claim: userKeyClaim }
      : { tenant };

    // Only frontendOnly asks Permit itself. The answer of the app's own login route is not shown.
    let reason: string | undefined;
    try {
      return await postJson(loginUrl, requestHeaders, json, async (response, abort) => {
        if (!response.ok) {
          if (frontendOnly) {
            reason = loginReason(await errorBody(response, abort));
          }
          throw new Error('The login was refused');
        }
        const data = await response.json();
        const value = frontendOnly ? data.redirect_url : data.url;
        if (typeof value !== 'string' || !value) {
          if (frontendOnly) {
            reason = loginReason(data);
          }
          throw new TypeError('Missing login response URL');
        }
        return value;
      });
    } catch (error) {
      this.isConnected = false;
      let message =
        "Error while trying to login, make sure that you've created a login as route " +
        'in your application and passed the right credentials';
      if (error instanceof RequestTimeoutError) {
        message = `The Permit Elements login request took longer than ${REQUEST_MS / 1000} seconds`;
      } else if (reason !== undefined) {
        message = `Error while trying to login: ${reason}`;
      }
      // oxlint-disable-next-line preserve-caught-error -- A cause could quote a credential.
      throw new Error(message);
    }
  }

  /**
   * Runs logins and logouts one at a time, in call order, so a logout can't race the login
   * before it, or a login the logout before it. When nothing is running, `operation` starts
   * at once, in the caller's task.
   */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.pending;
    let release!: () => void;
    const settled = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.pending = settled;
    const done = () => {
      if (this.pending === settled) this.pending = undefined;
      release();
    };
    let run: Promise<T>;
    try {
      run = previous === undefined ? operation() : previous.then(operation);
    } catch (error) {
      run = Promise.reject(error);
    }
    // The caller gets a promise of its own, so a rejection it ignores is still reported.
    return run.then(
      (value) => {
        done();
        return value;
      },
      (error) => {
        done();
        throw error;
      },
    );
  }

  login = (args: LoginInterface): Promise<boolean> => this.serialize(() => this.startLogin(args));

  private startLogin = async (options: LoginInterface): Promise<boolean> => {
    const {
      loginUrl,
      loginMethod = LoginMethod.cookie,
      tenant,
      userJwt,
      envId,
      elementIframeUrl,
      permitApiUrl: givenApiUrl = PERMIT_API_URL,
      trustedOrigins = [],
    } = options;
    if (options.userKeyClaim !== undefined) {
      warnOnce(claimDeprecation('userKeyClaim'));
    }
    const permitApiUrl = apiBase(givenApiUrl);
    if (permitApiUrl === undefined) {
      throw new Error(
        "login: permitApiUrl must be an http(s) URL or a path on this page's origin, " +
          'without a query or fragment',
      );
    }
    const trusted = trustedOrigins.map((entry) => trustedOrigin(entry));
    if (this.isConnected) {
      warnOnce(
        'login() did nothing: this page is already connected. Call logout() before another ' +
          'user or tenant logs in.',
      );
      return true;
    }
    let iframeUrl: string;
    if (loginMethod === LoginMethod.frontendOnly) {
      if (userJwt === undefined) {
        throw new Error('When using frontendOnly login, userJwt must be defined');
      }
      if (loginUrl !== undefined) {
        console.warn('When using frontendOnly login, loginUrl will be ignored');
      }
      const environment = envIdHex(envId);
      if (environment === undefined) {
        throw new Error(
          "login: envId must be the environment's id, not its key. The id is the envId value " +
            "in the iframe address that the dashboard's Generate Code dialog shows.",
        );
      }
      iframeUrl = await this.loginWithAjax({
        ...options,
        loginUrl: `${permitApiUrl}/v2/auth/${environment}/elements_fe_login_as`,
      });
      pageUrl(iframeUrl, "login: the address in Permit's answer");
    } else {
      if (!loginUrl) {
        throw new Error('When using bearer, header or cookie login, loginUrl must be defined');
      }
      pageUrl(loginUrl, 'login: loginUrl');
      if (loginMethod === LoginMethod.supportsPrivateBrowser) {
        if (!elementIframeUrl) {
          throw new Error(
            'When using supportsPrivateBrowser login, elementIframeUrl must be defined',
          );
        }
        const element = pageUrl(elementIframeUrl, 'login: elementIframeUrl');
        // From here on the element gets the token of this login only.
        this.elementTokens.stop(element);
        const iframeToken = await this.loginWithAjax({ ...options, loginUrl });
        // A logout() that waits was called after this login, so it ends this one too.
        if (this.waitingLogouts === 0) {
          this.elementTokens.send(iframeToken, element);
        }
        return true;
      }
      if (loginMethod === LoginMethod.bearer || loginMethod === LoginMethod.header) {
        iframeUrl = await this.loginWithAjax({ ...options, loginUrl });
        pageUrl(iframeUrl, "login: the address in the login route's answer");
      } else {
        // As in earlier versions, a method that LoginMethod doesn't have is a cookie login without a
        // tenant.
        const cookie = loginMethod === LoginMethod.cookie;
        iframeUrl = cookie && tenant ? withTenant(loginUrl, tenant) : loginUrl;
      }
    }

    const iframe = document.createElement('iframe');
    iframe.style.visibility = 'hidden';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.position = 'absolute';
    iframe.style.top = '-10px';
    iframe.style.left = '-10px';
    iframe.src = iframeUrl;
    return new Promise<boolean>((resolve, reject) => {
      // The login iframe's window, kept from when it was added: removing the iframe nulls
      // its contentWindow, which must not then match a message without a source.
      let frameWindow: Window | null = null;
      let afterLoad: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(limit);
        clearTimeout(afterLoad);
        window.removeEventListener('message', onMessage, false);
        iframe.remove();
      };
      const onMessage = (msg: MessageEvent) => {
        // Only our login iframe answers, and only from a Permit embed origin. A success
        // answer also sets where logout() and approve() go, so it is never taken from
        // trustedOrigins, which are for error pages.
        if (frameWindow === null || msg.source !== frameWindow) {
          return;
        }
        if (msg.data?.success === true && isPermitEmbedOrigin(msg.origin, permitApiUrl)) {
          finish();
          this.isConnected = true;
          this.me = msg.data.me;
          // Later calls for other environments go to the deployment that answered: the one
          // permitApiUrl names, or else Permit SaaS, staging or production by the answer's
          // origin (e.g. a login through a proxy permitApiUrl).
          const saasApiUrl = msg.origin.endsWith('.stg.permit.io')
            ? PERMIT_STG_API_URL
            : PERMIT_API_URL;
          this.permitApiUrl = isDeploymentEmbedOrigin(msg.origin, permitApiUrl)
            ? permitApiUrl
            : saasApiUrl;
          this.sessionOrigin = msg.origin;
          resolve(true);
        } else if (
          msg.data?.success === false &&
          isPermitEmbedOrigin(msg.origin, permitApiUrl, trusted)
        ) {
          finish();
          this.isConnected = false;
          reject(loginError(msg.data.error));
        }
      };
      const giveUp = (reason: string) => {
        finish();
        reject(new Error(reason));
      };
      const limit = setTimeout(() => {
        giveUp(
          `The Permit Elements login did not answer within ${LOGIN_FRAME_MS / 1000} seconds; ` +
            'not connected. A deployment other than Permit SaaS must pass its API URL as ' +
            'permitApiUrl.',
        );
      }, LOGIN_FRAME_MS);
      iframe.addEventListener('load', () => {
        clearTimeout(afterLoad);
        afterLoad = setTimeout(() => {
          giveUp(
            'The login page gave no answer: the login route did not redirect to ' +
              "Permit's login address, the login link was used or has expired, or " +
              'permitApiUrl does not name this deployment.',
          );
        }, AFTER_LOAD_MS);
      });
      window.addEventListener('message', onMessage, false);
      try {
        document.body.append(iframe);
      } catch (error) {
        finish();
        throw error;
      }
      frameWindow = iframe.contentWindow;
    });
  };

  approve = async (options: ApproveInterface): Promise<unknown> => {
    const {
      inviteCode,
      email,
      token,
      envId,
      user_key_claim = 'sub',
      attributes = {},
      permitApiUrl,
    } = options;
    if (options.user_key_claim !== undefined) {
      warnOnce(claimDeprecation('user_key_claim'));
    }
    if (options.attributes !== undefined) {
      warnOnce(
        'attributes is deprecated and will be removed in 1.0: it is not applied. Set user ' +
          'attributes from your backend.',
      );
    }
    const envHex = envIdHex(envId);
    if (envHex === undefined) {
      throw new Error('approve: envId must be a Permit environment id');
    }
    const embedOrigin =
      permitApiUrl === undefined && this.sessionEnvId() === envHex
        ? this.sessionOrigin
        : embedOriginFor(permitApiUrl ?? this.permitApiUrl, envHex);
    if (embedOrigin === undefined) {
      throw new Error('approve: permitApiUrl must be an http(s) URL');
    }
    if (
      typeof inviteCode !== 'string' ||
      inviteCode === '' ||
      inviteCode === '.' ||
      inviteCode === '..'
    ) {
      throw new Error('approve: inviteCode must be an invite code');
    }
    // One path segment, whatever the code holds.
    const code = encodeURIComponent(inviteCode);
    const approveUrl = `${embedOrigin}/v2/auth/${envHex}/user_invites/${code}/approve`;
    const params = {
      email,
      user_key_claim,
      attributes,
    };
    // Kept outside the request, so an error answer whose body stalls still reports its status.
    let status: number | undefined;
    try {
      const headers = { Authorization: `Bearer ${token}` };
      return await postJson(approveUrl, headers, params, async (response, abort) => {
        if (response.ok) {
          const text = await response.text();
          return text === '' ? '' : JSON.parse(text);
        }
        ({ status } = response);
        throw new ApproveError(status, approveReason(await errorBody(response, abort)));
      });
    } catch (error) {
      throw error instanceof ApproveError ? error : new ApproveError(status);
    }
  };

  logout = (logoutCustomUrl?: string): Promise<boolean> => {
    this.elementTokens.stopAll();
    this.waitingLogouts += 1;
    return this.serialize(() => {
      this.waitingLogouts -= 1;
      return this.endSession(logoutCustomUrl);
    });
  };

  /** The environment of the current login session, if it has one. */
  private sessionEnvId(): string | undefined {
    return this.sessionOrigin === undefined ? undefined : envIdHex(this.me?.actor?.env_id);
  }

  private endSession = async (logoutCustomUrl?: string): Promise<boolean> => {
    this.isConnected = false;
    let logoutUrl = logoutCustomUrl;
    if (logoutUrl) {
      pageUrl(logoutUrl, 'logout: logoutUrl');
    } else {
      // The session lives on the origin that answered its login; a session set some other
      // way (no login answer seen) is on the environment's embed origin.
      const embedOrigin =
        this.sessionOrigin ?? embedOriginFor(this.permitApiUrl, this.me?.actor?.env_id);
      if (embedOrigin === undefined) {
        // No Elements session known in this page (none logged in here, a page reload, a
        // supportsPrivateBrowser login): nothing to end without logoutCustomUrl.
        this.me = undefined;
        return false;
      }
      logoutUrl = `${embedOrigin}/v2/auth/logout`;
    }
    const iframe = document.createElement('iframe');
    iframe.id = 'permit-iframe-logout';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.position = 'absolute';
    iframe.src = logoutUrl;
    iframe.style.top = '-10px';
    iframe.style.left = '-10px';
    // The iframe is removed only once it has loaded or the wait is over: removing it earlier
    // would cancel the request.
    return new Promise<boolean>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        iframe.remove();
        resolve(true);
      };
      const timer = setTimeout(finish, LOGOUT_WAIT_MS);
      iframe.addEventListener('load', finish, { once: true });
      try {
        document.body.append(iframe);
      } catch (error) {
        clearTimeout(timer);
        throw error;
      }
      // Kept until here, so a logout that couldn't add its iframe can be tried again.
      this.me = undefined;
      this.sessionOrigin = undefined;
    });
  };

  help = (): string => {
    const helpMessage =
      'Permit elements lets you display Permit elements in your application.\n' +
      'To use this feature, follow these instructions: ' +
      'https://docs.permit.io/embeddable-uis/overview/';
    console.info(helpMessage);
    return helpMessage;
  };
}
