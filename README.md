# Permit Elements for JavaScript

Use `@permitio/permit-js` to sign users into [Permit Elements][overview],
embed a permissions UI in your application, and end the session when users sign out. The SDK
runs in the browser and includes TypeScript declarations.

## Install

```sh
npm install @permitio/permit-js
```

If several bundles on one page contain this SDK, give all of them the same version. Bundles with
different versions don't share a login.

## Which package do I need?

| Package | Use it to | Runs in |
| --- | --- | --- |
| `@permitio/permit-js` | Log users in to Permit Elements and show an Element in your page | The browser |
| [`permit-fe-sdk`][fe-sdk] | Show or hide parts of your own UI by the user's permissions | The browser |
| [`permitio`][node-sdk] | Check permissions, sync users and create the Elements login on your server | Node.js |

`permitio` needs a Permit API key, so never load it in a page. For other server languages, see
the [SDK overview][sdks].

## Embed an Element

1. [Create an Element][embed] and copy the iframe URL from **Generate Code**. Sync the user to
   Permit and assign a role in the tenant you want to show.
2. Follow the [login guide][login] to connect your app's authentication to Permit.
   The example below assumes a cookie-authenticated backend route at
   `/api/permit/login`. It must check the signed-in user's access to the tenant and redirect
   the login iframe to the Elements login URL. Keep the Permit API key on your server.
3. Place a container in your page and run the following code on the client after sign-in.
   Replace the example tenant and URL with your own values from trusted app configuration.

```html
<div id="permissions"></div>
```

```js
import permit, { LoginMethod } from '@permitio/permit-js';

const container = document.getElementById('permissions');
if (!container) throw new Error('The page has no element with the id "permissions".');

try {
  await permit.elements.login({
    loginMethod: LoginMethod.cookie,
    loginUrl: '/api/permit/login',
    tenant: 'example-tenant',
  });

  const frame = document.createElement('iframe');
  frame.title = 'Manage permissions';
  frame.src = 'https://example.invalid/replace-with-your-element-url';
  frame.width = '100%';
  frame.height = '600';
  container.replaceChildren(frame);
} catch {
  container.textContent = 'Could not open permissions. Please sign in again.';
}
```

The SDK uses a separate, hidden iframe for login. Waiting for `login()` before loading the
visible Element lets it use the authenticated session.

## Log out

Call `logout()` when your user signs out, and before another user or tenant logs in. It ends the
cookie session that `login()` opened since the page loaded, and resolves `false` when there is
none. While that session is open, another `login()` resolves `true` and sends no request. Remove
the Element first.

```js
import permit from '@permitio/permit-js';

document.getElementById('permissions')?.replaceChildren();
await permit.elements.logout();
```

`logout()` resolves when the logout page has loaded, or after 10 seconds. Permit answers without
a page, so expect the 10 seconds. A `login()` that you call in the meantime waits for them too.
Also end your application's own session when the user signs out.

After a `supportsPrivateBrowser` login, `logout()` stops sending the token to every Element and
resolves `false`. It does not end the session at Permit: an Element that already has its token can
use it for up to 24 hours, so remove the Element from the page too.

## Choose a login method

| `LoginMethod` | When to use it | Inputs |
| --- | --- | --- |
| `cookie` | Your backend recognizes a session cookie | `loginUrl` |
| `bearer` | Your backend accepts a user bearer token | `loginUrl`, `token` |
| `header` | Your backend needs custom authentication headers | `loginUrl`, `headers` |
| `frontendOnly` | You configured JWT validation in Permit | `envId`, `userJwt`, `tenant` |
| `supportsPrivateBrowser` | Embedded cookies are blocked | `loginUrl`, `elementIframeUrl` |

- `tenant` is optional for every method but `frontendOnly`. Your login route gets it in the query
  for `cookie`, and in the JSON body for the others.
- For `frontendOnly`, `envId` is the environment's ID, not its key. The iframe URL from the
  dashboard contains it as `envId`.
- For `supportsPrivateBrowser`, use the [private browsing setup][login]. Include
  `elementsToken=true` in the iframe URL, mount the iframe and pass its exact `src` as
  `elementIframeUrl`. The login promise resolves when the backend returns the Element token.
  The SDK then forwards the token to the iframe. You can mount the iframe later too: the SDK looks
  for it until it is there, and then sends the token for up to 30 seconds.
- With `supportsPrivateBrowser`, call `login()` once for each Element. The next `login()` with the
  same `elementIframeUrl` replaces a token that is still on its way, and a `login()` for another
  Element does not. So call `logout()` before another user or tenant logs in: it ends all of them.
- `loginUrl` and `elementIframeUrl` are http or https URLs, or paths on your page's origin.
- For a self-hosted deployment, set `permitApiUrl` to the deployment's API URL so the SDK
  can recognize its embed origin.

If the frame stays blank, see [Troubleshoot Permit Elements][help].

## Approve an invitation

The invitation email of the User Management Element links to your page with an `invite_code`
parameter. After the invited user has signed in to your application, `approve()` accepts the
invitation with their JWT. Permit verifies the JWT against the [JWKS of the environment][jwks].

```js
import permit, { ApproveError } from '@permitio/permit-js';

try {
  await permit.elements.approve({
    inviteCode: new URLSearchParams(window.location.search).get('invite_code') ?? '',
    email: 'invited-user@example.com',
    token: '<USER_JWT>',
    envId: '<ENVIRONMENT_ID>',
  });
} catch (error) {
  if (!(error instanceof ApproveError)) throw error;
  if (error.status !== undefined && error.status < 500) {
    console.error(`Permit refused the approval. Status: ${error.status}`);
  } else {
    console.error('The result is unknown. Check the invitation before you try again.');
  }
}
```

- `ApproveError` has the HTTP `status` of the answer and the reason in `detail`. The reason, which
  its `message` repeats, can contain an email address: show it as text and keep it out of logs.
- Without a `status`, or with a 5xx status, the invitation may have been approved. Check it
  before you try again.
- If a page can hold two copies of the SDK, check `error.name === 'ApproveError'` instead of
  `instanceof`.
- An empty `inviteCode`, or an `envId` or `permitApiUrl` that `approve()` can't use, is refused
  with a plain `Error` before any request.

## Deprecated in 0.8.0, removed in 1.0

Each of these writes one console warning per page when you use it.

| Name | What to do |
| --- | --- |
| `permit.proxy` | Remove it. Its service no longer exists, so every call is rejected. |
| `userKeyClaim` in `login()` | Delete the option. Permit reads the claim from the environment's [JWKS settings][jwks]. |
| `user_key_claim` in `approve()` | Delete the option, for the same reason. |
| `attributes` in `approve()` | Delete the option. It is not applied. Set user attributes from your backend. |

These write nothing to the console. You can change them now.

| Name | What to use |
| --- | --- |
| `permit.default` | The default import itself. |
| `permit.LoginMethod`, `permit.ApproveError` | `import { ApproveError, LoginMethod } from '@permitio/permit-js'` |
| `window._permit` | The import. |
| The types `LoginInterface` and `ApproveInterface` | `LoginOptions` and `ApproveOptions`. |
| The types of `permit.proxy` | Remove them with it. |

Keep using these three until you upgrade to 1.0. They write nothing to the console either.

| Name | What 1.0 has instead |
| --- | --- |
| `elementIframeUrl` in `login()` | `mount()`, which shows an Element. |
| `trustedOrigins` in `login()` | `embedUrl`, the address where the deployment serves the Elements. |
| `logout(logoutUrl)` | `logout({ envId })`, with the environment's ID. |

## Develop locally

Use the Node.js version in `.nvmrc` and the pnpm version in `package.json`.

```sh
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
pnpm test:consumer
```

See [Contributing][contribute] for checks and packaging, the [changelog][changes]
for past releases, and the [security policy][security] to report a vulnerability.

[MIT license](LICENSE)

[overview]: https://docs.permit.io/embeddable-uis/overview/
[embed]: https://docs.permit.io/embeddable-uis/embedding-elements/
[login]: https://docs.permit.io/embeddable-uis/element-login/
[help]: https://docs.permit.io/embeddable-uis/troubleshooting/
[jwks]: https://docs.permit.io/how-to/enforce-permissions/url-mapping/configuring-jwks/#user-key-claim
[fe-sdk]: https://www.npmjs.com/package/permit-fe-sdk
[node-sdk]: https://www.npmjs.com/package/permitio
[sdks]: https://docs.permit.io/sdk/sdks-overview/
[contribute]: https://github.com/permitio/permit-js/blob/main/CONTRIBUTING.md
[changes]: https://github.com/permitio/permit-js/blob/main/CHANGELOG.md
[security]: https://github.com/permitio/permit-js/blob/main/SECURITY.md
