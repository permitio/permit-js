# Permit Elements for JavaScript

The **Elements SDK**, `@permitio/permit-js`, logs your users in to [Permit Elements][overview],
shows an Element in your page, and ends the session when they sign out. It runs in the browser and
has no dependencies.

[API reference][reference] · [Changelog][changes] · [Upgrade from 0.x](MIGRATION.md)

## Install

```sh
npm install @permitio/permit-js
```

The package has an ES module, a CommonJS module and TypeScript declarations. It runs in Chrome and
Edge 107, Firefox 104, Safari 16 and later. Its code is ES2019, which older build tools such as
webpack 4 can read, and the types need TypeScript 4.3 or newer.

If several bundles on one page contain this SDK, give all of them the same version. Bundles with
different versions don't share a login.

## Which package do I need?

| Package | Use it to | Runs in |
| --- | --- | --- |
| `@permitio/permit-js` | Log users in to Permit Elements and show an Element in your page | The browser |
| [`permit-fe-sdk`][fe-sdk], the UI Permissions SDK | Show or hide parts of your own UI by the user's permissions | The browser |
| [`permitio`][node-sdk] | Check permissions, sync users and create the Elements login on your server | Node.js |

`permitio` needs a Permit API key, so never load it in a page. For other server languages, see
the [SDK overview][sdks].

## Show an Element

1. [Create an Element][embed]. **Generate Code** shows its address: `element` is the last part of
   the path, and `envId` is in the query. [Sync the user][sync] to Permit and assign a role in the
   tenant.
2. Add a login route to your server, here `GET /api/permit/login`. It finds the user in your own
   session, checks that the user may open the tenant, calls `loginAs` of a [server SDK][sdks] and
   redirects to its `redirect_url`. The [login guide][login] has the code. Keep the Permit API key
   on your server.
3. After your user has signed in, log in to Permit and mount the Element:

```html
<div id="permissions" style="height: 600px"></div>
```

```ts
import permit from '@permitio/permit-js';

const container = document.getElementById('permissions');
if (!container) throw new Error('The page has no element with the id "permissions".');

try {
  await permit.elements.login({ loginUrl: '/api/permit/login', tenant: 'example-tenant' });
  const { iframe } = permit.elements.mount(container, {
    element: 'user-management',
    envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
  });
  iframe.title = 'Manage permissions';
} catch (error) {
  console.error(error);
  container.textContent = 'Could not open permissions.';
}
```

## Log in

| `loginMethod` | Use it when | Options | Your login route |
| --- | --- | --- | --- |
| `cookie`, the default | Your server knows the user by a session cookie | `loginUrl` | `GET`, redirects to `redirect_url` |
| `bearer` | Your server takes a bearer token | `loginUrl`, `token` | `POST`, answers `{ "url": redirect_url }` |
| `header` | Your server takes headers of your own | `loginUrl`, `headers` | `POST`, answers `{ "url": redirect_url }` |
| `frontendOnly` | Permit verifies your users' JWTs with your [JWKS][jwks] | `envId`, `userJwt`, `tenant` | None |
| `supportsPrivateBrowser` | The browser refuses Permit's cookie | `loginUrl`, and `token` or `headers` if your route needs them | `POST`, answers `{ "url": element_bearer_token }` |

- `redirect_url` and `element_bearer_token` are fields of the answer of `loginAs`.
- When Permit refuses the user, `loginAs` still answers: with an `error`, without a token, and with
  a `redirect_url` whose page tells `login()` the reason. Pass that address on like any other.
- Every method takes `tenant`. Your login route gets it in the query for `cookie`, and in the JSON
  body for the others.
- `envId` is always the environment's id, not its key.
- A `POST` route on another origin than the page needs CORS headers that name the page's origin and
  allow credentials, `Content-Type`, and `Authorization` or your own headers.
- Each `login()` logs in again and replaces the session. Call it when your user signs in or changes
  the tenant: once for the page, not once for each Element.

## Mount, or bring your own iframe

- Call `mount()` after `login()` has resolved, once for each Element. `login()` and `logout()`
  remove the mounted Elements.
- The container must be an element of the page's own window. The iframe fills it, so give the
  container a height.
- `mount()` returns the `iframe`, which you can style and give a title, and `unmount()`, which
  removes it.
- If the address in **Generate Code** has more parameters, such as `tenantKey` or `darkMode`, pass
  them as options of the same name, `darkMode` as `true` or `false`.
- A cookie session outlives a reload: `mount()` works without a new `login()`. After
  `supportsPrivateBrowser`, log in on each page load.
- For an iframe that you render yourself, `elementUrl()` takes the same options and returns the
  address. After `supportsPrivateBrowser`, use `mount()`: only that hands the token to the Element.
- A session ends after 24 hours at most. The Element then asks the user to reload the page, and your
  page is not told. A reload helps only if your page calls `login()` when it loads.
- `login()` does not notice when the browser refuses Permit's cookie. If an Element says right after
  the login that the session has expired, use `supportsPrivateBrowser`.

### React, Vue and Svelte

Put the calls in one function, and call what it returns in the clean-up of your framework:

```ts
// show-permissions.ts
import permit from '@permitio/permit-js';

export function showPermissions(container: HTMLElement, tenant: string): () => void {
  let isCurrent = true;
  let unmount: (() => void) | undefined;
  permit.elements
    .login({ loginUrl: '/api/permit/login', tenant })
    .then(() => {
      if (!isCurrent) return;
      const envId = '0f0e0d0c-0b0a-4908-8706-050403020100';
      ({ unmount } = permit.elements.mount(container, { element: 'user-management', envId }));
    })
    .catch(() => {
      if (isCurrent) container.textContent = 'Could not open permissions.';
    });
  return () => {
    isCurrent = false;
    unmount?.();
    container.replaceChildren();
  };
}
```

```tsx
// React
'use client'; // Next.js needs this line.
import { useEffect, useRef } from 'react';
import { showPermissions } from './show-permissions';

export function Permissions({ tenant }: { tenant: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(
    () => (container.current ? showPermissions(container.current, tenant) : undefined),
    [tenant],
  );
  return <div ref={container} style={{ height: 600 }} />;
}
```

```vue
<!-- Vue 3.5 -->
<script setup lang="ts">
import { useTemplateRef, watchEffect } from 'vue';
import { showPermissions } from './show-permissions';

const { tenant } = defineProps<{ tenant: string }>();
const container = useTemplateRef<HTMLDivElement>('container');
watchEffect((onCleanup) => {
  if (container.value) onCleanup(showPermissions(container.value, tenant));
});
</script>

<template><div ref="container" style="height: 600px"></div></template>
```

```svelte
<!-- Svelte 5.29 -->
<script lang="ts">
  import { showPermissions } from './show-permissions';

  const { tenant }: { tenant: string } = $props();
</script>

<div style="height: 600px" {@attach (container) => showPermissions(container, tenant)}></div>
```

To show several Elements, mount all of them after one `login()`. If each component logs in, only the
last one shows its Element.

## Log out

```ts
import permit from '@permitio/permit-js';

const isConfirmed = await permit.elements.logout({
  envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
});
if (!isConfirmed) console.warn('Permit did not confirm the end of the Elements session.');
```

- Call it when your user signs out, and end your application's own session too. Changing the tenant
  needs no `logout()`.
- Wait for the result before your page goes to another address. Otherwise the browser can cancel the
  request, and the session stays open.
- `logout()` without options ends the browser's session in each environment that this page logged in
  to. After a reload the page knows none, and a login that failed can have opened one, so pass
  `envId`.
- It resolves `true` only when Permit confirmed the end of the session. With `envId`, that is also
  when the browser had none. It resolves `false` when you pass no `envId` and this page knows no
  session, when Permit did not confirm within 10 seconds, and after `supportsPrivateBrowser`, which
  has no cookie session.
- It rejects when an option is wrong, for example an empty `envId`. End your application's own
  session then too.
- `logout()` does not end the token of a `supportsPrivateBrowser` login: it stays valid at Permit
  for up to 24 hours.

## Handle errors

`login()`, `logout()` and `approve()` reject with an `ElementsError`, and `mount()` and
`elementUrl()` throw one. Its `code` says why:

| `code` | What to do |
| --- | --- |
| `INVALID_OPTIONS` | Correct the call: an option is missing, empty, misspelled or of another login method, or `mount()` did not wait for a successful `login()`. Nothing was sent. |
| `USER_NOT_FOUND` | Sync the user to Permit and assign a role in the tenant. |
| `TENANT_NOT_FOUND` | Check the tenant's key, or create the tenant in Permit. |
| `FORBIDDEN_ACCESS` | Give your login route the API key of the environment, with write or admin access. |
| `LOGIN_REFUSED` | Your login route refused, see `status`, or Permit did for another reason, see `message`. When a `cookie` route refuses, the code is `INVALID_RESPONSE`. |
| `INVALID_RESPONSE` | Check what your login route answers, and the `frame-src` of your [Content-Security-Policy](#content-security-policy). For `supportsPrivateBrowser` it can also mean that Permit refused the user: `loginAs` then gives no token. |
| `REQUEST_FAILED` | The network, CORS or the `connect-src` of your [Content-Security-Policy](#content-security-policy) stopped a request. The browser's console says which. |
| `TIMEOUT` | No answer to one step of the call within 10 seconds. In Firefox, a missing `frame-src` gives this code too. A login can be tried again. For `approve()`, see [below](#approve-an-invitation). |
| `UNSUPPORTED_ENVIRONMENT` | Call it in a browser page, not on a server. If your page removed the hidden login iframe, leave it there. |
| `APPROVE_REFUSED` | Permit refused the invitation. The reason is in `detail`. |

- A minor release may add a code, so keep a default branch.
- Compare `code`, not `instanceof`: a page can hold the ES module and the CommonJS module, each with
  its own class.
- `message` is written for developers, so show your users a text of your own. It can contain the
  user's or the tenant's key: if you show it, show it as text, not as HTML. It never contains what
  your login route answered.

## Approve an invitation

The invitation email of the User Management Element links to your page with an `invite_code`
parameter. After the invited user has signed in to your application, `approve()` accepts the
invitation with their JWT. Permit verifies the JWT against the [JWKS of the environment][jwks].

```ts
import permit from '@permitio/permit-js';
import type { ElementsError } from '@permitio/permit-js';

export async function approveInvitation(email: string, token: string): Promise<string> {
  try {
    const user = await permit.elements.approve({
      inviteCode: new URLSearchParams(window.location.search).get('invite_code') ?? '',
      email,
      token,
      envId: '0f0e0d0c-0b0a-4908-8706-050403020100',
    });
    return `Welcome, ${user.key}.`;
  } catch (error) {
    const { code, status = 0 } = error as ElementsError;
    if (code === 'INVALID_OPTIONS') return 'This invitation link is not valid.';
    if (code === 'APPROVE_REFUSED' && status < 500) return 'Permit refused the invitation.';
    return 'We could not confirm the approval. Check the invitation before you try again.';
  }
}
```

- After `REQUEST_FAILED`, `TIMEOUT`, `INVALID_RESPONSE` or a 5xx `status`, the invitation may have
  been approved.
- `message` and `detail` of the error can contain an email address, so keep them out of logs.

## Content-Security-Policy

If your page has a policy, it has to allow what you use:

| Directive | Source | For |
| --- | --- | --- |
| `frame-src` | `https://embed.permit.io` | The Elements, and the reason of a refused login |
| `frame-src` | `https://*.embed.api.permit.io` | `login()`, except `supportsPrivateBrowser`, and `logout()` |
| `frame-src` | The origin of your login route | `cookie` |
| `connect-src` | The origin of your login route | `bearer`, `header` and `supportsPrivateBrowser` |
| `connect-src` | `https://api.permit.io` | `frontendOnly` |
| `connect-src` | `https://*.embed.api.permit.io` | `approve()` |

Set `frame-ancestors` too, so that no other site can show your page in a frame.

## Other deployments

For a deployment other than Permit's cloud, for example a local or staging stack, pass both of its
addresses to `login()`:

- `permitApiUrl`: its API URL.
- `embedUrl`: where it serves the Elements.

Keep both in one object and pass it to every call. A call that gets none uses those of the last
`login()` call in the page, so after a reload pass them again. In the policy above, use its hosts in
place of `api.permit.io` and `embed.permit.io`. On localhost or an IP address, the origin of its API
also takes the place of `https://*.embed.api.permit.io`.

If your own server forwards requests to Permit's cloud, pass its address as `permitApiUrl`: a path
such as `/permit-api`, or the full address. When it is not on the origin of your page, also pass
`embedUrl: 'https://embed.permit.io'`. Only the request of a `frontendOnly` login goes there.

## Help

If an Element stays blank, see [Troubleshoot Permit Elements][help]. To work on this SDK, see
[Contributing][contribute]. To report a vulnerability, see the [security policy][security].

[MIT license](LICENSE)

[overview]: https://docs.permit.io/embeddable-uis/overview/
[embed]: https://docs.permit.io/embeddable-uis/embedding-elements/
[login]: https://docs.permit.io/embeddable-uis/element-login/
[sync]: https://docs.permit.io/how-to/sync-users/
[help]: https://docs.permit.io/embeddable-uis/troubleshooting/
[jwks]: https://docs.permit.io/how-to/enforce-permissions/url-mapping/configuring-jwks/
[fe-sdk]: https://www.npmjs.com/package/permit-fe-sdk
[node-sdk]: https://www.npmjs.com/package/permitio
[sdks]: https://docs.permit.io/sdk/sdks-overview/
[reference]: https://permitio.github.io/permit-js/
[contribute]: https://github.com/permitio/permit-js/blob/main/CONTRIBUTING.md
[changes]: https://github.com/permitio/permit-js/blob/main/CHANGELOG.md
[security]: https://github.com/permitio/permit-js/blob/main/SECURITY.md
