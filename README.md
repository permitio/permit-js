# Permit Elements for JavaScript

Use `@permitio/permit-js` to sign users into [Permit Elements][overview],
embed a permissions UI in your application, and end the session when users sign out. The SDK
runs in the browser and includes TypeScript declarations.

## Install

```sh
npm install @permitio/permit-js
```

## Embed an Element

1. [Create an Element][embed] and copy the iframe URL from **Get code**. Sync the user to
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
visible Element lets it use the authenticated session. When switching tenants, remove the
Element and log out before the next login.

```js
container.replaceChildren();
await permit.elements.logout();
```

Also end your application's own session when the user signs out.

## Choose a login method

| `LoginMethod` | When to use it | Inputs |
| --- | --- | --- |
| `cookie` | Your backend recognizes a session cookie | `loginUrl`, optional `tenant` |
| `bearer` | Your backend accepts a user bearer token | `loginUrl`, `token` |
| `header` | Your backend needs custom authentication headers | `loginUrl`, `headers` |
| `frontendOnly` | You configured JWT validation in Permit | `envId`, `userJwt`, `tenant` |
| `supportsPrivateBrowser` | Embedded cookies are blocked | `loginUrl`, `elementIframeUrl` |

- For `frontendOnly`, use the environment ID shown in the dashboard.
- For `supportsPrivateBrowser`, use the [private browsing setup][login]. Include
  `elementsToken=true` in the iframe URL, mount the iframe and pass its exact `src` as
  `elementIframeUrl`. The login promise resolves when the backend returns the Element token.
  The SDK then forwards the token to the iframe.
- For a self-hosted deployment, set `permitApiUrl` to the deployment's API URL so the SDK
  can recognize its embed origin.

If the frame stays blank, see [Troubleshoot Permit Elements][help].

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
[contribute]: https://github.com/permitio/permit-js/blob/main/CONTRIBUTING.md
[changes]: https://github.com/permitio/permit-js/blob/main/CHANGELOG.md
[security]: https://github.com/permitio/permit-js/blob/main/SECURITY.md
