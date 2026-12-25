import type { ApproveError } from '#src/elements';

export enum LoginMethod {
  bearer = 'bearer',
  header = 'header',
  cookie = 'cookie',
  frontendOnly = 'frontendOnly',
  supportsPrivateBrowser = 'supportsPrivateBrowser',
}

/** @deprecated Use `LoginOptions`, the same type. Removed in 1.0. */
export interface LoginInterface {
  loginMethod: LoginMethod;
  /** Your app's login route: an http(s) URL, or a path on the page's origin. */
  loginUrl?: string;
  tenant?: string;
  token?: string;
  headers?: Record<string, string>;
  userJwt?: string;
  /** The environment's id (a UUID, with or without dashes), not its key. For frontendOnly. */
  envId?: string;
  /**
   * @deprecated Permit reads the claim from the environment's JWKS settings. Delete the option.
   * Removed in 1.0.
   */
  userKeyClaim?: string;
  /**
   * The deployment's API URL (http or https). Login answers are accepted from its embed
   * origin (`<env id>.embed.<its host>`, or the API URL's own origin on localhost or an IP
   * address), so a deployment other than Permit SaaS must pass it. A path on the page's
   * origin (e.g. `/permit-api`, a same-origin proxy for a frontendOnly login, or `/` for
   * the page's root) is accepted too; success answers are then taken from Permit SaaS origins
   * only. One trailing `/` is dropped. A query or fragment is refused.
   */
  permitApiUrl?: string;
  /**
   * More origins a login error answer is accepted from, e.g. the origin of a self-hosted
   * deployment's login error page. Each entry must be an http(s) URL; only its origin is
   * compared. A success answer is never taken from them.
   *
   * @deprecated Keep it until you upgrade to 1.0, which takes the deployment's `embedUrl` instead.
   */
  trustedOrigins?: readonly string[];
  /**
   * The `src` of the element's iframe: an http(s) URL, or a path on the page's origin. For
   * supportsPrivateBrowser, which needs one login() for each element.
   *
   * @deprecated Keep it until you upgrade to 1.0, which shows an element with `mount()` instead.
   */
  elementIframeUrl?: string;
}

/** @deprecated Use `ApproveOptions`, the same type. Removed in 1.0. */
export interface ApproveInterface {
  inviteCode: string;
  email: string;
  token: string;
  envId: string;
  /**
   * @deprecated Permit reads the claim from the environment's JWKS settings. Delete the option.
   * Removed in 1.0.
   */
  user_key_claim?: string;
  /**
   * @deprecated approve() still sends it, but it is not applied: a user the approval
   * creates starts with no attributes, and an existing user keeps its own. Set a user's
   * attributes from your backend, with an API key, through the Permit users API. Removed in
   * 1.0.
   */
  attributes?: object;
  /**
   * The deployment's API URL (http or https). Defaults to that of the deployment that
   * answered the last successful login, or Permit SaaS. approve() does not wait for a login
   * still running, so pass it when a login may not have finished.
   */
  permitApiUrl?: string;
}

/** The options of `login()`. */
export type LoginOptions = LoginInterface;

/** The options of `approve()`. */
export type ApproveOptions = ApproveInterface;

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface FoAzInterface {
  proxyId: string;
  token: string;
}

export interface Elements {
  /**
   * Runs after any login() or logout() still running. Resolves true once connected. When
   * already connected it resolves true and sends nothing: call logout() before another user or
   * tenant logs in. A supportsPrivateBrowser login resolves true once its login request
   * returns, and then hands the token to the element iframe (isConnected stays false): it looks
   * for the iframe until the page has it, and sends the token until the element confirms, for at
   * most 30 seconds. The next login() for the same elementIframeUrl replaces that, and logout()
   * ends it.
   * Rejects with the error page's message (a string) on an error answer, and with an Error
   * when an option the login method needs is missing, loginUrl, elementIframeUrl or the address
   * in the login request's answer is not an http(s) URL, permitApiUrl is neither an http(s)
   * URL nor a path on the page's origin or has a query or fragment, a frontendOnly login's
   * envId is not an environment id, a trustedOrigins entry is not an http(s) URL, the login
   * request fails or takes over 10 seconds, the login iframe can't be added, or it
   * gets no answer within 10 seconds of being added or 3 seconds of loading a page (e.g. a
   * deployment other than Permit SaaS did not pass permitApiUrl).
   */
  login: (options: LoginInterface) => Promise<boolean>;
  /**
   * Approves the invite `inviteCode` with the invitee's `token`, and resolves to the answer's
   * JSON body (an empty string for an empty one). Rejects with a plain Error, before any
   * request, when envId is not a Permit environment id, permitApiUrl is not an http(s) URL or
   * inviteCode is empty, `.` or `..`; otherwise with an ApproveError (exported from the
   * package), whose `status` is the HTTP status of an error answer and `detail` the backend's
   * reason.
   */
  approve: (options: ApproveInterface) => Promise<any>;
  logout: {
    /**
     * Stops handing tokens to element iframes at once. The rest runs after any login() or
     * logout() still running. Resolves true once the logout URL of the session this page logged
     * in has loaded or after 10 seconds, or false when no session is known here to end, as after
     * a supportsPrivateBrowser login. Rejects if its iframe can't be added.
     */
    (): Promise<boolean>;
    /**
     * As without an argument, but loads `logoutUrl`. Rejects if that is not an http(s) URL.
     *
     * @deprecated Keep it until you upgrade to 1.0, which takes the environment's id instead:
     * `logout({ envId })`.
     */
    // oxlint-disable-next-line typescript/unified-signatures -- Only this form is deprecated.
    (logoutUrl?: string): Promise<boolean>;
  };
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface Proxy {
  getProxy: (options: FoAzInterface) => PermitProxy;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface getInterface {
  url: string;
  params?: any;
  headers?: any;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface postInterface {
  url: string;
  data?: any;
  params?: any;
  headers?: any;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface putInterface {
  url: string;
  data?: any;
  params?: any;
  headers?: any;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface deleteInterface {
  url: string;
  data?: any;
  params?: any;
  headers?: any;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface patchInterface {
  url: string;
  data?: any;
  params?: any;
  headers?: any;
}

/** @deprecated It belongs to `permit.proxy`. Removed in 1.0. */
export interface PermitProxy {
  get: (options: getInterface) => Promise<any>;
  post: (options: postInterface) => Promise<any>;
  put: (options: putInterface) => Promise<any>;
  delete: (options: deleteInterface) => Promise<any>;
  patch: (options: patchInterface) => Promise<any>;
}

export interface Permit {
  elements: Elements;
  /** @deprecated The service behind it no longer exists: every call rejects. Removed in 1.0. */
  proxy: Proxy;
  /** @deprecated Use the default import itself, not its `default`. Removed in 1.0. */
  readonly default: Permit;
  /** @deprecated Import `LoginMethod` from the package by its name. Removed in 1.0. */
  readonly LoginMethod: typeof LoginMethod;
  /** @deprecated Import `ApproveError` from the package by its name. Removed in 1.0. */
  readonly ApproveError: typeof ApproveError;
}
