# Migrating to @permitio/permit-js 1.0

This guide covers the upgrade of the Elements SDK, `@permitio/permit-js`, from 0.5, 0.6, 0.7 or
0.8. It describes the changes we know. The
[guide on `main`](https://github.com/permitio/permit-js/blob/main/MIGRATION.md) can have later
additions.

The import, `permit.elements.login()` and an iframe of your own after a cookie, bearer, header or
`frontendOnly` login work as before. Most apps change how they switch tenants (A1), read the result
of `logout()` (A2) and handle errors (E1).

## Upgrade

1. Install 1.0: `npm install @permitio/permit-js@1`.
2. Run your type check. [Changes that TypeScript finds](#changes-that-typescript-finds) explains its
   errors.
3. Go through [Changes that TypeScript does not find](#changes-that-typescript-does-not-find). They
   compile, and behave in another way.
4. Try a sign-in, a tenant switch, a sign-out and a login that Permit refuses.

A coding agent can do this with the
[skill in this package](skills/permit-js-1-migration/SKILL.md).

1.0 is ES2022 code, built for Chrome and Edge 107, Firefox 104, Safari 16 and later. 0.8 was ES2020
code, and earlier versions ES2015. For older browsers, let your bundler compile this package too.
The type declarations need TypeScript 4.5 or newer.

## Changes that TypeScript does not find

### A1 · `login()` always logs in

While the page was connected, `login()` in 0.x resolved `true` and sent nothing. In 1.0 each call
logs in and replaces the session of the page.

- Call it when your user signs in or changes the tenant: once for the page, not once for each
  component or render.
- Delete a `logout()` whose only purpose is to let the next `login()` run. Keep the one that runs
  when your user signs out.
- Before you switch, remove the iframes you added yourself. The SDK removes only those of `mount()`.
- When a login fails, the earlier session can still be there at Permit. `logout()` ends it.
- A login to another environment ends the session of the earlier one in the background, and doesn't
  report the result. The `login()` after it waits until that is over: normally a moment, and at most
  10 seconds. A page that reloads right away can cancel it. If any of this matters, call `logout()` first and read its
  result.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export async function switchTenant(tenant: string): Promise<void> {
  await permit.elements.logout();
  await permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant,
  });
}
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export async function switchTenant(tenant: string): Promise<void> {
  await permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant,
  });
}
```

### A2 · `logout()` is true only when Permit confirmed it

`logout()` resolved `true` at once in 0.5, and after a wait of up to 10 seconds in 0.6 to 0.8. In
1.0 it takes a moment, and `true` means that Permit confirmed the end of the session. `false` means
that it did not within 10 seconds, or that this page knows no session.

After a `supportsPrivateBrowser` login the result is always `false`: the token of an element stays
valid until it expires. `logout({ envId })` still ends a cookie session of that environment.

The page knows the session of its own `login()`. After a reload, pass `envId`. With a deployment
other than Permit's cloud, pass its addresses too (C3).

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

export async function signOut(): Promise<void> {
  await permit.elements.logout();
  window.location.assign('/signed-out');
}
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export async function signOut(envId: string): Promise<void> {
  const isConfirmed = await permit.elements.logout({ envId });
  if (!isConfirmed) console.warn('Permit did not confirm the end of the Elements session.');
  window.location.assign('/signed-out');
}
```

### A3 · Log in once, then mount every element

`login()` and `logout()` remove the elements that `mount()` added. `mount()` throws
`INVALID_OPTIONS` while one of them runs, after a login that failed and after `logout()`. So
components that each log in and show an element take each other's element away. Log in once, wait
for it, then mount all of them.

After a reload, a session with a cookie is still there: `mount()` works without a new `login()`.

```ts
// Before (0.5 to 0.8): called for each element. Only the first call logged in.
import permit, { LoginMethod } from '@permitio/permit-js';

export async function showElement(container: HTMLElement, src: string): Promise<void> {
  await permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
  });
  const iframe = document.createElement('iframe');
  iframe.src = src;
  container.replaceChildren(iframe);
}
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export async function showElements(
  users: HTMLElement,
  logs: HTMLElement,
  envId: string,
): Promise<void> {
  await permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
  });
  permit.elements.mount(users, { element: 'user-management', envId });
  permit.elements.mount(logs, { element: 'audit-logs', envId });
}
```

### A4 · `isConnected` covers every login method and is read-only

`isConnected` stayed `false` after a `supportsPrivateBrowser` login. In 1.0 it is `true` after every
login that succeeded, until `logout()` or the next `login()` is called. The types have it now.

Code can't set it any more. To log in again, call `login()` (A1).

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

const elements = permit.elements as unknown as { isConnected: boolean };

export const isLoggedIn = (): boolean => elements.isConnected;
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export const isLoggedIn = (): boolean => permit.elements.isConnected;
```

### A10 · A cookie login names the tenant once

With the option `tenant` and a `tenant` parameter in `loginUrl`, a cookie login rejects with
`INVALID_OPTIONS`, because the two can name different tenants. Keep the option.

Pass the tenant's key as it is. The SDK encodes it for the address, which 0.5 did not.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (tenant: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: `/api/permit/login?tenant=${encodeURIComponent(tenant)}`,
    tenant,
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (tenant: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant,
  });
```

### A11 · `envId` is always the environment's id

Every call that takes `envId` refuses an environment key with `INVALID_OPTIONS`. The id is a UUID,
with or without dashes. The dashboard's **Generate Code** dialog shows it as `envId` in the address
of the iframe. If you build that address yourself, `elementUrl()` does it for you.

```ts
// Before (0.5 to 0.8)
export const src = 'https://embed.permit.io/user-management?envId=production&darkMode=true';
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export const src = permit.elements.elementUrl({
  element: 'user-management',
  envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
  darkMode: true,
});
```

### A12 · Undocumented members are gone

`permit.elements` no longer has `me`, `isDev`, `help()`, `permitApiUrl`, `config` or
`loginWithAjax()`. None of them was in the types. Keep the signed-in user in your own code.

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

const elements = permit.elements as unknown as { me?: { actor?: { email?: string } } };

export const userEmail = (): string | undefined => elements.me?.actor?.email;
```

```ts
// After (1.0)
interface AppUser {
  readonly email: string;
}

export const userEmail = (user: AppUser): string => user.email;
```

### E1 · `login()` rejects with an `ElementsError`

`login()` rejected with a string when Permit refused the login, and with a plain `Error` otherwise.
In 1.0 it always rejects with an `ElementsError`. Compare its `code`, not its text: when Permit
refuses a `frontendOnly` login, `message` no longer names the user or the tenant.

| 0.x | `code` in 1.0 |
| --- | --- |
| `'User not found…'` | `USER_NOT_FOUND` |
| `'Tenant not found…'` | `TENANT_NOT_FOUND` |
| `'Forbidden access…'` | `FORBIDDEN_ACCESS` |
| Another string | `LOGIN_REFUSED` |
| `Error('Error while trying to login…')` | `LOGIN_REFUSED` with the HTTP `status`, `REQUEST_FAILED` without an answer, `INVALID_RESPONSE` for an answer without the address or token |
| `Error('The Permit Elements login request took longer…')` | `TIMEOUT` |
| `Error('The Permit Elements login did not answer…')`, `Error('The login page gave no answer…')`; 0.5 never settled | `TIMEOUT` after 10 seconds, or `INVALID_RESPONSE` 3 seconds after a page without an answer has loaded |
| `Error('When using … must be defined')` | `INVALID_OPTIONS` |

- Don't use `instanceof`: a page can hold the ES module and the CommonJS file of the package, each
  with its own class.
- `message` can contain the user's or tenant's key: show it as text, not as HTML.
- A refused `frontendOnly` login can have the `status` 200, because Permit also refuses in a 200
  answer.
- When your page removes the hidden login iframe, `login()` rejects at once with
  `UNSUPPORTED_ENVIRONMENT`. Don't clear `document.body` while it runs.
- Test mocks that reject with a string need `new ElementsError('USER_NOT_FOUND', 'User not found')`.

```ts
// Before (0.5 to 0.8)
export function loginErrorText(error: unknown): string {
  if (typeof error === 'string') {
    return error.startsWith('User not found') ? 'Ask your admin for access.' : error;
  }
  return error instanceof Error ? error.message : 'The login failed.';
}
```

```ts
// After (1.0)
import type { ElementsError } from '@permitio/permit-js';

export function loginErrorText(error: unknown): string {
  if (!(error instanceof Error)) return 'The login failed.';
  const { code, message } = error as ElementsError;
  return code === 'USER_NOT_FOUND' ? 'Ask your admin for access.' : message;
}
```

### E2 · `approve()` rejects with a code

- Options that `approve()` can't use reject with an `ElementsError`, code `INVALID_OPTIONS`. That
  was a plain `Error`.
- An HTTP error rejects with an `ApproveError`, code `APPROVE_REFUSED`, with `status` and `detail`.
  `message` is Permit's own text now, without `Error while trying to approve invite (403): ` before
  it. A list of reasons is only in `detail`.
- A 2xx answer without the user's `id` and `key` rejects with an `ApproveError`, code
  `INVALID_RESPONSE`. It has a `status` too, so a `status` no longer means a refusal.
- After `INVALID_RESPONSE`, `REQUEST_FAILED`, `TIMEOUT` or a 5xx `status`, the invitation may have
  been approved. Check it before you try again.

In 0.5 and 0.6 every failure was a plain `Error`.

```ts
// Before (0.7 to 0.8)
import { ApproveError } from '@permitio/permit-js';

export function approveErrorText(error: unknown): string {
  if (!(error instanceof ApproveError)) return 'The invitation link is not valid.';
  return error.status === undefined ? 'Check the invitation first.' : 'Permit refused it.';
}
```

```ts
// After (1.0)
import type { ElementsError } from '@permitio/permit-js';

export function approveErrorText(error: unknown): string {
  const { code, status = 0 } = error as ElementsError;
  if (code === 'INVALID_OPTIONS') return 'The invitation link is not valid.';
  const isRefused = code === 'APPROVE_REFUSED' && status < 500;
  return isRefused ? 'Permit refused it.' : 'Check the invitation first.';
}
```

### E3 · An empty or unknown option is refused

An option that is an empty string, `null` or of another type, such as a number as `tenant`, rejects
with `INVALID_OPTIONS`. 0.x left out an empty `tenant` of a cookie login. Leave an option out, or
pass `undefined`, when you have no value.

So does an option that the call doesn't know, for example a misspelled `permitApiURL`, which 0.x
ignored. TypeScript doesn't find one in an object that you build before the call. An unknown
`loginMethod` and `headers` with one name in two spellings are refused too.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (tenant?: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant: tenant ?? '',
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (tenant?: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant,
  });
```

### C3 · Another deployment passes both of its addresses

Only the addresses of Permit's cloud are built in. For any other deployment, for example a local or
staging stack, pass `permitApiUrl` and `embedUrl`. `login()` refuses one without the other with
`INVALID_OPTIONS`, and so do `approve()` and `logout({ envId })` for an `embedUrl` alone. Neither
address can have a query or a fragment.

Keep both in one object and pass it to every call. A call that gets none uses those of the last
`login()` call in this page. After a reload there is none, so pass them again.

```ts
// Before (0.6 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    permitApiUrl: 'https://permit-api.example.com',
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    permitApiUrl: 'https://permit-api.example.com',
    embedUrl: 'https://permit-embed.example.com',
  });
```

### C5 · A proxy on another host passes `embedUrl` too

This is about a server of yours that forwards requests to Permit's cloud. When it is on the site of
your page, nothing changes: `permitApiUrl` is its path, such as `/permit-api`, or its full address.

On another host or port, also pass `embedUrl: 'https://embed.permit.io'`. An address elsewhere that
comes alone can be another deployment whose `embedUrl` is missing (C3), so `login()` refuses it.
0.x accepted it.

Only the request of a `frontendOnly` login goes to the proxy. The hidden iframes of `login()` and
`logout()`, the request of `approve()` and the Elements go to Permit directly.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (userJwt: string, tenant: string, envId: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.frontendOnly,
    userJwt,
    tenant,
    envId,
    permitApiUrl: 'https://proxy.example.com/permit-api',
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (userJwt: string, tenant: string, envId: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.frontendOnly,
    userJwt,
    tenant,
    envId,
    permitApiUrl: 'https://proxy.example.com/permit-api',
    embedUrl: 'https://embed.permit.io',
  });
```

### W1 · Requests no longer carry `user_key_claim` and `attributes`

A `frontendOnly` login sent `user_key_claim` when you passed `userKeyClaim`. `approve()` always sent
both, `sub` and `{}` by default. 1.0 sends neither, so change the stubs and tests that expect them.
A8 is about the options.

```ts
// Before (0.5 to 0.8): the body of the request of approve()
export const body = { email: 'invited-user@example.com', user_key_claim: 'sub', attributes: {} };
```

```ts
// After (1.0)
export const body = { email: 'invited-user@example.com' };
```

### W2 · A login route answers the address that `loginAs` gave

For a bearer or header login, the `url` that your login route answers must be the `redirect_url`
that `loginAs` of your server SDK gave. With another address, such as a page of your app that
redirects to it, `login()` rejects with `INVALID_RESPONSE`. Your login route itself may still
redirect.

```ts
// Before (0.5 to 0.8)
export const routes = {
  '/api/permit/login': () => Response.json({ url: '/api/permit/go' }),
  '/api/permit/go': (redirectUrl: string) => Response.redirect(redirectUrl),
};
```

```ts
// After (1.0)
export const routes = {
  '/api/permit/login': (redirectUrl: string) => Response.json({ url: redirectUrl }),
};
```

### W3 · A `frontendOnly` login and `approve()` follow no redirect

Their requests fail with `REQUEST_FAILED` when the server behind `permitApiUrl` redirects them, for
example from `http` to `https`. Pass the final address.

```ts
// Before (0.5 to 0.8)
export const permitApiUrl = 'http://permit-api.example.com';
```

```ts
// After (1.0)
export const permitApiUrl = 'https://permit-api.example.com';
```

### W4 · `logout()` waits for a message, not for a page

This is about tests with a stand-in for Permit. `logout()` opens `/v2/auth/logout?notify=1`, and
takes one of two answers: a page that posts `{ message_type: 'logged_out' }` to its parent, or an
empty answer with status 204. After an empty one it opens `/v2/healthy` on the same origin, which
must have a page. With a stand-in that answers another page, `logout()` resolves `false`.

`login()` and `logout()` remove their hidden iframe as soon as it answered. WebKit can report its
request as cancelled then, so a test that fails on failed requests must allow those of both calls.

A stand-in for the login page must post its success from the origin of the environment,
`https://<envId without dashes>.embed.api.permit.io`. When the host of `permitApiUrl` is localhost
or an IP address, that is the origin of `permitApiUrl` itself. `login()` no longer takes a success
from `https://embed.permit.io`.

```ts
// Before (0.5 to 0.8): the page of the stand-in, by its address
export const pages = { '/v2/auth/logout': '<p>Logged out</p>' };
```

```ts
// After (1.0)
export const pages = {
  '/v2/auth/logout?notify=1':
    "<script>parent.postMessage({ message_type: 'logged_out' }, '*');</script>",
};
```

## Changes that TypeScript finds

TypeScript reports a removed option where you write it in the call, but not when it comes from a
variable or a spread. It doesn't report `token` together with `headers` (T4) either.

There, and in JavaScript, you see these changes when the code runs. The options of A5 to A8 and T4
reject with `INVALID_OPTIONS` before any request. What A9, C1 and C2 name is `undefined`.

### A5 · `logout(url)` becomes `logout({ envId })`

`logout()` takes the environment's id, not an address. As a click handler it gets the event and
refuses that too: use `() => permit.elements.logout()`. A2 describes the result.

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

export const logOut = (): Promise<boolean> =>
  permit.elements.logout(
    'https://0f0e0d0c0b0a49088706050403020100.embed.api.permit.io/v2/auth/logout',
  );
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export const logOut = (): Promise<boolean> =>
  permit.elements.logout({ envId: '0f0e0d0c-0b0a-4908-8706-050403020100' });
```

### A6 · `elementIframeUrl` becomes `mount()`

A `supportsPrivateBrowser` login in 0.x handed its token to one iframe, which you had to add
yourself. Now log in once, wait for it, then call `mount()` for each element. It adds the iframe
with the right address and hands it the token, also when the iframe loads again. All elements of a
page use this one login, so a page can't hold logins to two tenants at once any more.

- Delete your own iframe and the `elementsToken=true` parameter.
- The rest of the iframe's address becomes options of `mount()`. The last part of its path is
  `element`. `envId`, `tenantKey`, `resourceKey`, `resourceInstanceKey` and `darkMode` keep their
  names, and `darkMode` is a boolean.
- On another deployment, pass both of its addresses to `login()` and to `mount()` (C3). `mount()`
  refuses an `embedUrl` that the login did not name, because it would get the token.
- To change an option, such as `darkMode`, call `unmount()` and mount again. In a framework, mount
  in the effect that runs after the login, and unmount in its clean-up.
- `mount()` gives the iframe a width and height of 100%, so the container needs a height. For other
  sizes and a title, use the `iframe` that it returns.
- Don't use the address of `elementUrl()` in your own iframe here. Such an iframe never gets the
  token.
- Your login route doesn't change: it still answers the `element_bearer_token` of `loginAs` as
  `url`.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export async function showUsers(container: HTMLElement, envId: string): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.src = `https://embed.permit.io/user-management?envId=${envId}&elementsToken=true`;
  container.replaceChildren(iframe);
  await permit.elements.login({
    loginMethod: LoginMethod.supportsPrivateBrowser,
    loginUrl: '/api/permit/private-login',
    elementIframeUrl: iframe.src,
  });
}
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export async function showUsers(container: HTMLElement, envId: string): Promise<() => void> {
  await permit.elements.login({
    loginMethod: LoginMethod.supportsPrivateBrowser,
    loginUrl: '/api/permit/private-login',
  });
  const { iframe, unmount } = permit.elements.mount(container, {
    element: 'user-management',
    envId,
  });
  iframe.title = 'Users';
  return unmount;
}
```

### A7 · `trustedOrigins` becomes `embedUrl`

Pass the address where the deployment serves the elements, as in C3. It is one address, not a list.

```ts
// Before (0.6 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    permitApiUrl: 'https://permit-api.example.com',
    trustedOrigins: ['https://permit-embed.example.com'],
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    permitApiUrl: 'https://permit-api.example.com',
    embedUrl: 'https://permit-embed.example.com',
  });
```

### A8 · `userKeyClaim`, `user_key_claim` and `attributes` are removed

- `userKeyClaim` in `login()` and `user_key_claim` in `approve()`: delete the option. Permit reads
  the claim from the environment's [JWKS settings][claim], and `sub` when they name none. If you
  pass another claim, set it there before you upgrade.
- `attributes` in `approve()`: delete the option. It was not applied. Set the attributes of a user
  from your backend.

A deployment other than Permit's cloud can be older than this setting. Check that first: without the
setting, Permit reads `sub`.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (userJwt: string, tenant: string, envId: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.frontendOnly,
    userJwt,
    tenant,
    envId,
    userKeyClaim: 'email',
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (userJwt: string, tenant: string, envId: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: LoginMethod.frontendOnly,
    userJwt,
    tenant,
    envId,
  });
```

### A9 · `permit.proxy` is removed

Its service no longer exists, so its calls already failed. Call your own backend, and check the
permission there with a [server SDK](https://docs.permit.io/sdk/sdks-overview/).

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

export const readDocument = (token: string): Promise<unknown> =>
  permit.proxy
    .getProxy({ proxyId: 'documents', token })
    .get({ url: 'https://app.example.com/documents/1' });
```

```ts
// After (1.0)
export const readDocument = (token: string): Promise<Response> =>
  fetch('https://app.example.com/documents/1', { headers: { Authorization: `Bearer ${token}` } });
```

### C1 · `window._permit` is gone

Import the package where you need it. Two copies of one version on a page share the login. Two
different versions don't, so load one version. 0.8 has `window._permit` too, but not in its types.

```ts
// Before (0.5 to 0.7)
import '@permitio/permit-js';

export const logOut = (): Promise<boolean> => window._permit.elements.logout();
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export const logOut = (): Promise<boolean> => permit.elements.logout();
```

### C2 · `permit.default` is gone

In an ES module project, the default import of 0.5 to 0.7 was the whole module, so the SDK was
`permit.default`. Now the default import is the SDK itself. `permit.LoginMethod` and
`permit.ApproveError` are gone too: import them by name.

`require('@permitio/permit-js').default` stays.

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

export const logOut = (): Promise<boolean> => permit.default.elements.logout();
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export const logOut = (): Promise<boolean> => permit.elements.logout();
```

### C4 · Only the package itself can be imported

Imports of `@permitio/permit-js/dist/*` stopped working in 0.8. Import from `@permitio/permit-js`.

The package has no dependencies any more. Delete the overrides that your package manager has for its
`axios` or `ky`, and add these packages to your own dependencies if your code imports them.

```ts
// Before (0.5 to 0.7)
import { LoginMethod } from '@permitio/permit-js/dist/types';

export const loginMethod = LoginMethod.cookie;
```

```ts
// After (1.0)
import { LoginMethod } from '@permitio/permit-js';

export const loginMethod = LoginMethod.cookie;
```

### T1 · Type names

| 0.x | 1.0 |
| --- | --- |
| `LoginInterface` | `LoginOptions` |
| `ApproveInterface` | `ApproveOptions` |
| `Proxy`, `PermitProxy`, `FoAzInterface`, `getInterface`, `postInterface`, `putInterface`, `deleteInterface`, `patchInterface` | Removed (A9) |

`Elements` keeps its name. A test stand-in of that type now also needs `isConnected`, `mount()` and
`elementUrl()`, and its `login()` resolves `true`, not `boolean`.

```ts
// Before (0.5 to 0.8)
import permit, { type LoginInterface } from '@permitio/permit-js';

export const logIn = (options: LoginInterface): Promise<boolean> => permit.elements.login(options);
```

```ts
// After (1.0)
import permit, { type LoginOptions } from '@permitio/permit-js';

export const logIn = (options: LoginOptions): Promise<boolean> => permit.elements.login(options);
```

### T2 · The type of one login method

`LoginMethod` is an object and a type now, not an enum. As a value, `LoginMethod.cookie` works as
before, and so does `'cookie'`. As a type, one method is `typeof LoginMethod.cookie`.

```ts
// Before (0.5 to 0.8)
import type { LoginMethod } from '@permitio/permit-js';

export type RouteMethod = LoginMethod.cookie | LoginMethod.bearer;
```

```ts
// After (1.0)
import type { LoginMethod } from '@permitio/permit-js';

export type RouteMethod = typeof LoginMethod.cookie | typeof LoginMethod.bearer;
```

### T3 · `approve()` resolves an `ApprovedUser`

The result was `any`. Now it has `id`, `key` and an `email` that can be missing or `null`. Check a
field that is not in the type before you use it.

```ts
// Before (0.5 to 0.8)
import permit from '@permitio/permit-js';

export async function approve(inviteCode: string, token: string): Promise<string> {
  const user = await permit.elements.approve({
    inviteCode,
    email: 'invited-user@example.com',
    token,
    envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
  });
  return user.email;
}
```

```ts
// After (1.0)
import permit from '@permitio/permit-js';

export async function approve(inviteCode: string, token: string): Promise<string> {
  const user = await permit.elements.approve({
    inviteCode,
    email: 'invited-user@example.com',
    token,
    envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
  });
  return user.email ?? user.key;
}
```

### T4 · Each login method has its own options

`LoginOptions` is a union: each method has its required options and refuses those of the others.
Delete the options that the method doesn't use. Without `loginMethod` the login is a cookie login,
which takes no `token`, `headers`, `userJwt` or `envId`. For `supportsPrivateBrowser`, pass `token`
or `headers`, not both.

`Omit<LoginOptions, 'loginMethod'>` keeps only the options that all methods share. Build the whole
object for each method, as here.

```ts
// Before (0.5 to 0.8)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (token?: string): Promise<boolean> =>
  permit.elements.login({
    loginMethod: token === undefined ? LoginMethod.cookie : LoginMethod.bearer,
    loginUrl: '/api/permit/login',
    ...(token !== undefined && { token }),
  });
```

```ts
// After (1.0)
import permit, { LoginMethod } from '@permitio/permit-js';

export const logIn = (token?: string): Promise<boolean> => {
  const loginUrl = '/api/permit/login';
  return permit.elements.login(
    token === undefined
      ? { loginMethod: LoginMethod.cookie, loginUrl }
      : { loginMethod: LoginMethod.bearer, loginUrl, token },
  );
};
```

### T5 · The constructor of `ApproveError`

It takes the code and the message first. Only tests should need it.

```ts
// Before (0.7 to 0.8)
import { ApproveError } from '@permitio/permit-js';

export const refused = new ApproveError(403, 'The invitation has expired.');
```

```ts
// After (1.0)
import { ApproveError } from '@permitio/permit-js';

export const refused = new ApproveError('APPROVE_REFUSED', 'Permit refused the approval.', {
  status: 403,
  detail: 'The invitation has expired.',
});
```

[claim]: https://docs.permit.io/how-to/enforce-permissions/url-mapping/configuring-jwks/#user-key-claim
