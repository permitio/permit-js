/**
 * How the page proves who the user is. `LoginMethod.bearer` and `'bearer'` are the same value.
 */
export declare const LoginMethod: {
  /** Your login route knows the user by its own session cookie. The default. */
  readonly cookie: "cookie";
  /** Your login route takes `Authorization: Bearer <token>`. */
  readonly bearer: "bearer";
  /** Your login route takes your own headers. */
  readonly header: "header";
  /** No login route: Permit verifies the user's JWT with the environment's JWKS. */
  readonly frontendOnly: "frontendOnly";
  /** Your login route returns an Elements token, for browsers that refuse Permit's cookie. */
  readonly supportsPrivateBrowser: "supportsPrivateBrowser";
};
export type LoginMethod = (typeof LoginMethod)[keyof typeof LoginMethod];
/**
 * The two addresses of a deployment other than Permit's cloud. Pass both, or neither for the cloud.
 * Every call takes them, so one object can hold them. Where one is left out, a call other than
 * `login()` uses that of the last `login()` call in this page.
 */
interface DeploymentOptions {
  /**
   * The deployment's API URL (http or https), or the address of a proxy that forwards to Permit's
   * cloud: a path, or a full address. Only a `frontendOnly` login sends its request to a proxy.
   * One that is not on the page's own origin needs `embedUrl: 'https://embed.permit.io'` with it.
   * Default: `https://api.permit.io`.
   */
  permitApiUrl?: string | undefined;
  /** Where the deployment serves the elements. Default: `https://embed.permit.io`. */
  embedUrl?: string | undefined;
}
interface CookieLogin extends DeploymentOptions {
  loginMethod?: typeof LoginMethod.cookie | undefined;
  /** Your GET route. It redirects to the `redirect_url` that the server SDK's `loginAs` gave. */
  loginUrl: string;
  /**
   * Added to `loginUrl` as the query parameter `tenant`. Not together with a `tenant` parameter
   * in `loginUrl`.
   */
  tenant?: string | undefined;
  /** Not an option of a cookie login: set `loginMethod`. */
  token?: undefined;
  /** Not an option of a cookie login: set `loginMethod`. */
  headers?: undefined;
  /** Not an option of a cookie login: set `loginMethod`. */
  userJwt?: undefined;
  /** Not an option of a cookie login: set `loginMethod`. */
  envId?: undefined;
}
interface BearerLogin extends DeploymentOptions {
  loginMethod: typeof LoginMethod.bearer;
  /** Your POST route. It answers `{ "url": <redirect_url of loginAs> }`. */
  loginUrl: string;
  /** Sent to `loginUrl` as `Authorization: Bearer <token>`. The SDK does not send it to Permit. */
  token: string;
  /** Sent to `loginUrl` in the JSON body as `tenant`. */
  tenant?: string | undefined;
}
interface HeaderLogin extends DeploymentOptions {
  loginMethod: typeof LoginMethod.header;
  /** Your POST route. It answers `{ "url": <redirect_url of loginAs> }`. */
  loginUrl: string;
  /** Sent to `loginUrl`, and on to where it redirects. */
  headers: Readonly<Record<string, string>>;
  /** Sent to `loginUrl` in the JSON body as `tenant`. */
  tenant?: string | undefined;
}
interface FrontendOnlyLogin extends DeploymentOptions {
  loginMethod: typeof LoginMethod.frontendOnly;
  /** The signed-in user's JWT from your identity provider. Sent to Permit only. */
  userJwt: string;
  /** The environment's id (a UUID, with or without dashes). Not its key. */
  envId: string;
  /** Key or id of the tenant. */
  tenant: string;
}
interface PrivateBrowserLogin extends DeploymentOptions {
  loginMethod: typeof LoginMethod.supportsPrivateBrowser;
  /** Your POST route. It answers `{ "url": <element_bearer_token of loginAs> }`. */
  loginUrl: string;
  /** Sent to `loginUrl` in the JSON body as `tenant`. */
  tenant?: string | undefined;
  /** Sent to `loginUrl` as `Authorization: Bearer <token>`. Not together with `headers`. */
  token?: string | undefined;
  /** Sent to `loginUrl`, and on to where it redirects. Not together with `token`. */
  headers?: Readonly<Record<string, string>> | undefined;
}
type LoginOptions = CookieLogin | BearerLogin | HeaderLogin | FrontendOnlyLogin | PrivateBrowserLogin;
/** The addresses are read only together with `envId`. */
interface LogoutOptions extends DeploymentOptions {
  /**
   * The environment whose cookie session to end, by id. Needed when this page did not run
   * `login()`, for example after a reload.
   */
  envId?: string | undefined;
}
/** What to show. The dashboard's Generate Code dialog shows `element` and `envId`. */
interface ElementOptions extends DeploymentOptions {
  /** The element's key or id: the last part of the path of the dashboard's iframe `src`. */
  element: string;
  /** The environment's id (a UUID, with or without dashes). Not its key. */
  envId: string;
  /** Dark colours. Only User Management and Audit Log read it. */
  darkMode?: boolean | undefined;
  /** Access Request and Operation Approval: the tenant's key. */
  tenantKey?: string | undefined;
  /** Access Request on a resource: the resource's key. */
  resourceKey?: string | undefined;
  /** Elements on a resource instance: the instance's key. */
  resourceInstanceKey?: string | undefined;
}
interface MountedElement {
  /** The iframe, to size it, style it or give it a `title` in the user's language. */
  readonly iframe: HTMLIFrameElement;
  /** Removes the iframe and stops handing it the session's token. Safe to call twice. */
  readonly unmount: () => void;
}
/**
 * Why a call failed. A minor release may add a code, so keep a default branch.
 *
 * - `INVALID_OPTIONS`: an option is missing, malformed, removed or unknown to the call. Nothing
 *   was sent. Also `mount()` during a login or logout, or after one that left nobody logged in.
 * - `UNSUPPORTED_ENVIRONMENT`: the call needs a browser page and there is none, or the page removed
 *   the login frame.
 * - `REQUEST_FAILED`: a request got no HTTP answer (network, CORS, Content-Security-Policy), or
 *   Permit's API redirected it.
 * - `TIMEOUT`: no answer within 10 seconds. In Firefox also a page that `frame-src` blocked.
 * - `INVALID_RESPONSE`: an answer arrived that is not the one expected, or the login frame loaded a
 *   page that gives none: a cookie login route that refused, or a page that `frame-src` blocked.
 * - `USER_NOT_FOUND`, `TENANT_NOT_FOUND`, `FORBIDDEN_ACCESS`: Permit's reasons to refuse a login.
 * - `LOGIN_REFUSED`: Permit refused for another reason, or your login route did, except that of a
 *   cookie login.
 * - `APPROVE_REFUSED`: Permit refused the approval. See `status` and `detail`.
 */
type ElementsErrorCode = "INVALID_OPTIONS" | "UNSUPPORTED_ENVIRONMENT" | "REQUEST_FAILED" | "TIMEOUT" | "INVALID_RESPONSE" | "USER_NOT_FOUND" | "TENANT_NOT_FOUND" | "FORBIDDEN_ACCESS" | "LOGIN_REFUSED" | "APPROVE_REFUSED";
interface ApproveOptions extends DeploymentOptions {
  /** `invite_code` from the invitation link. */
  inviteCode: string;
  /** The invited email address. */
  email: string;
  /** The invited user's JWT, which Permit verifies with the environment's JWKS. */
  token: string;
  /** The environment's id (a UUID, with or without dashes). Not its key. */
  envId: string;
}
/** The Permit user that the approval created or updated. Other fields may be present. */
interface ApprovedUser {
  readonly id: string;
  readonly key: string;
  readonly email?: string | null;
}
interface Elements {
  /**
   * True from a login that succeeded in this page until `logout()` or the next `login()`
   * starts. Not a check that the session is still valid at Permit.
   */
  readonly isConnected: boolean;
  /**
   * Logs the user in and replaces the session of an earlier login in this page. Removes the
   * mounted elements first. Runs after a `login()` or `logout()` that is still running.
   * Rejects with an ElementsError.
   */
  readonly login: (options: LoginOptions) => Promise<true>;
  /**
   * Removes the mounted elements and ends the session. Resolves true only when Permit
   * confirmed that the session ended, with `envId` also when the browser had none. Resolves false
   * without `envId` when this page knows no session, when Permit did not confirm within 10
   * seconds, and always after a `supportsPrivateBrowser` login, whose token stays valid until it
   * expires.
   * Rejects only when its options are invalid or there is no page to end the session in.
   */
  readonly logout: (options?: LogoutOptions) => Promise<boolean>;
  /**
   * Shows an element in `container` and, after a `supportsPrivateBrowser` login, hands it the
   * session's token. Call it after `login()` has resolved. Throws an ElementsError.
   */
  readonly mount: (container: HTMLElement, options: ElementOptions) => MountedElement;
  /**
   * The URL of an element, for an iframe you render yourself. Works without a browser. After a
   * `supportsPrivateBrowser` login use `mount()`: only that hands the token to the element.
   */
  readonly elementUrl: (options: ElementOptions) => string;
  /** Approves an invitation as the invited user. Rejects with an ElementsError. */
  readonly approve: (options: ApproveOptions) => Promise<ApprovedUser>;
}
/** The default export of the package. */
interface PermitJs {
  readonly elements: Elements;
}
declare const permit: PermitJs;
/** Every failure of this SDK. It never holds a token, a header value or a JWT. */
export declare class ElementsError extends Error {
  /** `'ElementsError'`, or `'ApproveError'` for the subclass. */
  override readonly name: string;
  readonly code: ElementsErrorCode;
  /** The HTTP status, when the answer to this SDK's own request is the reason. */
  readonly status: number | undefined;
  constructor(code: ElementsErrorCode, message: string, options?: {
    status?: number | undefined;
  });
}
/** `approve()` failed after its options were accepted. */
export declare class ApproveError extends ElementsError {
  override readonly name = "ApproveError";
  /** Permit's reason from the answer body, when it gave one. It can hold the email. */
  readonly detail: unknown;
  constructor(code: ElementsErrorCode, message: string, options?: {
    status?: number | undefined;
    detail?: unknown;
  });
}
export { type ApproveOptions, type ApprovedUser, type BearerLogin, type CookieLogin, type DeploymentOptions, type ElementOptions, type Elements, type ElementsErrorCode, type FrontendOnlyLogin, type HeaderLogin, type LoginOptions, type LogoutOptions, type MountedElement, type PermitJs, type PrivateBrowserLogin, permit as default };