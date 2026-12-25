import { invalid } from '#src/errors';
import type { DeploymentOptions } from '#src/types';

/** Where the calls of one deployment go. */
export interface Deployment {
  /**
   * What the path of a request to Permit is added to: the API URL, or the address of a proxy that
   * forwards to Permit's cloud. Without a trailing `/`.
   */
  readonly apiBase: string;
  /** The API's origin, which names the environment origins. The cloud's for a proxy. */
  readonly apiOrigin: string;
  /** Where the elements are served. Without a trailing `/`. */
  readonly embedUrl: string;
  /** The origin of `embedUrl`. */
  readonly embedOrigin: string;
}

interface Address {
  readonly base: string;
  readonly origin: string;
}

const CLOUD_API = 'https://api.permit.io';
const CLOUD_EMBED = 'https://embed.permit.io';

/** Any page's origin, to check a relative address where the page itself doesn't matter. */
export const ANY_PAGE = 'https://page.invalid';

/** `address` parsed, when it is an http(s) URL. A relative one is too when there is a `page`. */
export function httpUrl(address: string, page?: string): URL | undefined {
  try {
    const url = new URL(address, page);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Without one trailing `/`. Undefined when `url` has more than an origin and a path. */
function toAddress(url: URL | undefined): Address | undefined {
  if (url === undefined || url.href !== url.origin + url.pathname) return undefined;
  return { base: url.href.replace(/\/$/u, ''), origin: url.origin };
}

/** Reads the two addresses; the cloud's where one is left out. Throws INVALID_OPTIONS. */
export function readDeployment(given: DeploymentOptions): Deployment {
  const { permitApiUrl = CLOUD_API, embedUrl } = given;
  // Without a page, as on a server, nothing is sent to a path.
  const page = globalThis.location?.origin ?? ANY_PAGE;
  const isPath = permitApiUrl.startsWith('/');
  const api = toAddress(httpUrl(permitApiUrl, isPath ? page : undefined));
  // One such as `//example.com` is not a path: it leaves the page's origin.
  if (api === undefined || (isPath && api.origin !== page)) {
    throw invalid(
      "permitApiUrl must be an http(s) URL, or a path on the page's own origin that starts with " +
        '/, without a query, fragment or password.',
    );
  }
  const embed = toAddress(httpUrl(embedUrl ?? CLOUD_EMBED));
  if (embed === undefined) {
    throw invalid('embedUrl must be an http(s) URL without a query, fragment or password.');
  }
  // A full address elsewhere, alone, can also be another deployment whose embedUrl is missing.
  const isProxy =
    isPath || (embed.origin === CLOUD_EMBED && (embedUrl !== undefined || api.origin === page));
  return {
    apiBase: api.base,
    apiOrigin: isProxy ? CLOUD_API : api.origin,
    embedUrl: embed.base,
    embedOrigin: embed.origin,
  };
}

/** Throws INVALID_OPTIONS when one address is the cloud's and the other is not. */
export function requireOneDeployment(given: DeploymentOptions): void {
  const { apiOrigin, embedOrigin } = readDeployment(given);
  if ((apiOrigin === CLOUD_API) !== (embedOrigin === CLOUD_EMBED)) {
    throw invalid(
      'permitApiUrl and embedUrl must name one deployment: pass both, or neither for the cloud ' +
        'of Permit, see C3 in MIGRATION.md. When permitApiUrl is a proxy to the cloud, pass ' +
        `embedUrl: '${CLOUD_EMBED}' with it, see C5.`,
    );
  }
}

/** An environment id as 32 lower-case hex digits, or undefined when it is none. */
export function envIdHex(envId: unknown): string | undefined {
  if (typeof envId !== 'string') return undefined;
  const hex = envId.replaceAll('-', '').toLowerCase();
  return /^[0-9a-f]{32}$/u.test(hex) ? hex : undefined;
}

/** On localhost or an IP address the API's origin holds the sessions of every environment. */
function hasOneOrigin({ apiOrigin }: Deployment): boolean {
  const { hostname } = new URL(apiOrigin);
  return hostname === 'localhost' || /^(?:[\d.]+|\[.+\])$/u.test(hostname);
}

/** The origin that holds the sessions of an environment. `envId` is 32 hex digits. */
export function environmentOrigin(deployment: Deployment, envId: string): string {
  const { apiOrigin } = deployment;
  return hasOneOrigin(deployment) ? apiOrigin : apiOrigin.replace('//', `//${envId}.embed.`);
}

/** The origin of the environment that a call names, at the call's API or that of the last login. */
export function namedOrigin(
  { envId, permitApiUrl, embedUrl }: DeploymentOptions & { readonly envId: string },
  last: DeploymentOptions,
): string {
  const api = permitApiUrl ?? last.permitApiUrl;
  // Such a call would go to Permit's cloud, although it names another deployment.
  if (embedUrl !== undefined) requireOneDeployment({ permitApiUrl: api, embedUrl });
  // The login's embedUrl says what its permitApiUrl is, and nothing about another one.
  const embed = embedUrl ?? (api === last.permitApiUrl ? last.embedUrl : undefined);
  return environmentOrigin(readDeployment({ permitApiUrl: api, embedUrl: embed }), envId);
}

/** The environment id that an environment origin names, or undefined when it names none. */
export function environmentOf(origin: string): string | undefined {
  return /^https?:\/\/([0-9a-f]{32})\.embed\./u.exec(origin)?.[1];
}

/**
 * The origin of the address that an accepted login request answered. Undefined unless that is an
 * http(s) address on an origin that may answer the login. For a login that it refuses, Permit gives
 * an address on `embedOrigin`, whose page says why.
 */
export function loginAddressOrigin(
  deployment: Deployment,
  address: string,
  only?: string,
): string | undefined {
  const origin = httpUrl(address)?.origin;
  return origin !== undefined && mayRefuse(deployment, origin, only) ? origin : undefined;
}

/**
 * Whether `origin` may say that a login succeeded: an environment origin of the deployment, and no
 * other than `only` when that is given.
 */
export function maySucceed(deployment: Deployment, origin: string, only?: string): boolean {
  if (only !== undefined && origin !== only) return false;
  if (hasOneOrigin(deployment)) return origin === deployment.apiOrigin;
  const envId = environmentOf(origin);
  return envId !== undefined && origin === environmentOrigin(deployment, envId);
}

/** Whether `origin` may say that a login was refused: as for a success, or `embedOrigin`. */
export function mayRefuse(deployment: Deployment, origin: string, only?: string): boolean {
  return origin === deployment.embedOrigin || maySucceed(deployment, origin, only);
}
