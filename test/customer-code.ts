import permit, {
  ApproveError,
  type ApproveOptions,
  type DeploymentOptions,
  ElementsError,
  type ElementsErrorCode,
  LoginMethod,
} from '#src/index';
// oxlint-disable-next-line no-namespace -- To look for names that the package doesn't export.
import type * as sdk from '#src/index';

// Code as customers write it. It never runs: `pnpm typecheck` fails when a call doesn't compile,
// and when a line under @ts-expect-error does.

function done(_loggedIn: boolean): void {}

function failed(err: unknown): void {
  console.error('Permit Elements login failed', err);
}

/** The four logins of the 0.x docs, unchanged. */
export function loginsOfTheDocs(): void {
  permit.elements
    .login({
      loginMethod: LoginMethod.cookie,
      loginUrl: 'https://example.com/login_cookie',
      tenant: '<TENANT_KEY>',
    })
    .then(done)
    .catch(failed);
  permit.elements
    .login({
      loginUrl: 'https://example.com/login_header',
      tenant: '<TENANT_KEY>',
      loginMethod: LoginMethod.bearer,
      token: '<USER_ACCESS_TOKEN>',
    })
    .then(done)
    .catch(failed);
  permit.elements
    .login({
      loginUrl: 'https://example.com/login_header',
      tenant: '<TENANT_KEY>',
      loginMethod: LoginMethod.header,
      headers: { '<AUTH_HEADER_NAME>': '<AUTH_HEADER_VALUE>' },
    })
    .then(done)
    .catch(failed);
  permit.elements
    .login({
      loginMethod: LoginMethod.frontendOnly,
      userJwt: '<YOUR_USER_JWT>',
      tenant: '<TENANT_KEY>',
      envId: '<YOUR_ENV_ID>',
    })
    .then(done)
    .catch(failed);
}

export async function everyOtherCall(
  container: HTMLElement,
  envId: string,
  deployment: DeploymentOptions,
): Promise<unknown[]> {
  const { login, logout, approve, mount, elementUrl, isConnected } = permit.elements;
  const method: LoginMethod = LoginMethod.cookie;
  const cookie: typeof LoginMethod.cookie = 'cookie';
  const loggedIn: Promise<boolean> = login({ loginUrl: '/login', ...deployment });
  const ended: Promise<boolean> = logout();
  await logout({ envId, ...deployment });

  const mounted = mount(container, { element: 'members', envId, darkMode: true, ...deployment });
  mounted.iframe.title = 'Members';
  mounted.unmount();
  const address: string = elementUrl({ element: 'members', envId, tenantKey: 'acme' });

  const invite: ApproveOptions = { inviteCode: 'code', email: 'a@example.com', token: 't', envId };
  const { id, key, email } = await approve({ ...invite, ...deployment });
  const user: string[] = [id, key];

  // @ts-expect-error -- logout() takes no address.
  await logout('https://example.com/logout');
  // @ts-expect-error -- mount() hands the token over, and no address holds it.
  elementUrl({ element: 'members', envId, elementsToken: true });
  // @ts-expect-error -- Nobody can set isConnected.
  permit.elements.isConnected = true;

  return [method, cookie, loggedIn, ended, isConnected, address, user, email];
}

export function describeError(error: unknown): string {
  if (error instanceof ApproveError) return `${error.code} ${error.status} ${error.detail}`;
  if (!(error instanceof ElementsError)) return String(error);
  const known: ElementsErrorCode = 'USER_NOT_FOUND';
  return error.code === known ? 'Sync the user first' : `${error.code} ${error.status}`;
}

type DefaultExport = typeof permit;

/** What 0.x had. */
export type Removed = [
  // @ts-expect-error -- The service behind it is gone.
  DefaultExport['proxy'],
  // @ts-expect-error -- A named import replaces it.
  DefaultExport['LoginMethod'],
  // @ts-expect-error -- A named import replaces it.
  DefaultExport['ApproveError'],
  // @ts-expect-error -- The default import is the instance itself.
  DefaultExport['default'],
  // @ts-expect-error -- LoginOptions replaces it.
  sdk.LoginInterface,
  // @ts-expect-error -- ApproveOptions replaces it.
  sdk.ApproveInterface,
  // @ts-expect-error -- typeof LoginMethod.cookie replaces it.
  LoginMethod.cookie,
];
