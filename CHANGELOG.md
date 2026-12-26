# Changelog

This log covers the [GitHub releases](https://github.com/permitio/permit-js/releases) of the
Elements SDK, `@permitio/permit-js`, and two of the versions that are only on npm: 0.5.4 and 0.5.1.

## [1.0.1](https://github.com/permitio/permit-js/releases/tag/1.0.1) · 2026-12-26

### Fixed

- Apps on older build tools, such as Create React App 4 with webpack 4, can build with this package.
  The code is ES2019. It was ES2022 in 1.0.0 and ES2020 in 0.8.0, and versions 0.5 to 0.7 depended
  on Ky, whose code is newer than ES2019 too. The supported browsers are the same.
- The type declarations need TypeScript 4.3 or newer. In 0.8.0 and 1.0.0 they needed 4.5.

## [1.0.0](https://github.com/permitio/permit-js/releases/tag/1.0.0) · 2026-12-25

The [migration guide](MIGRATION.md) shows each change with the code before and after. The ids below
link to its entries. A [skill](skills/permit-js-1-migration/SKILL.md) lets a coding agent do the
upgrade. Both are in the npm package.

### Before you upgrade

- `login()` logs in each time and replaces the session of the page. While the page was connected, it
  resolved `true` without a request. [A1](MIGRATION.md#a1--login-always-logs-in)
- `logout()` resolves `true` only when Permit confirmed that the session ended.
  [A2](MIGRATION.md#a2--logout-is-true-only-when-permit-confirmed-it),
  [W4](MIGRATION.md#w4--logout-waits-for-a-message-not-for-a-page)
- `login()` and `logout()` remove the Elements that `mount()` added. Log in once, then mount all of
  them. [A3](MIGRATION.md#a3--log-in-once-then-mount-every-element)
- `login()` rejects with an `ElementsError`, never with a string. `approve()` rejects with one for
  options it can't use, and `ApproveError` extends it.
  [E1](MIGRATION.md#e1--login-rejects-with-an-elementserror),
  [E2](MIGRATION.md#e2--approve-rejects-with-a-code),
  [T5](MIGRATION.md#t5--the-constructor-of-approveerror)
- An option that is empty, unknown to the call or of another login method is refused with
  `INVALID_OPTIONS` before any request.
  [E3](MIGRATION.md#e3--an-empty-or-unknown-option-is-refused),
  [T4](MIGRATION.md#t4--each-login-method-has-its-own-options)
- `envId` is the environment's id in every call, and a cookie login names the tenant once.
  [A11](MIGRATION.md#a11--envid-is-always-the-environments-id),
  [A10](MIGRATION.md#a10--a-cookie-login-names-the-tenant-once)
- Only the addresses of Permit's cloud are built in. Another deployment, a staging one included,
  passes `permitApiUrl` and `embedUrl`.
  [C3](MIGRATION.md#c3--another-deployment-passes-both-of-its-addresses)
- A proxy to Permit's cloud that is not on the origin of your page passes
  `embedUrl: 'https://embed.permit.io'` too.
  [C5](MIGRATION.md#c5--a-proxy-on-another-host-passes-embedurl-too)
- The login route of a bearer or header login answers the address that `loginAs` gave.
  [W2](MIGRATION.md#w2--a-login-route-answers-the-address-that-loginas-gave)
- The requests of a `frontendOnly` login and of `approve()` follow no redirect, and no longer carry
  `user_key_claim` and `attributes`.
  [W3](MIGRATION.md#w3--a-frontendonly-login-and-approve-follow-no-redirect),
  [W1](MIGRATION.md#w1--requests-no-longer-carry-user_key_claim-and-attributes)
- The code is ES2022, built for Chrome and Edge 107, Firefox 104, Safari 16 and later. It was
  ES2020.
- TypeScript: `LoginOptions` is a union with one type for each login method, `LoginMethod` is an
  object and no enum, and `approve()` resolves an `ApprovedUser`.
  [T4](MIGRATION.md#t4--each-login-method-has-its-own-options),
  [T2](MIGRATION.md#t2--the-type-of-one-login-method),
  [T3](MIGRATION.md#t3--approve-resolves-an-approveduser)

### Removed

- `elementIframeUrl`: use `mount()`. [A6](MIGRATION.md#a6--elementiframeurl-becomes-mount)
- `trustedOrigins`: use `embedUrl`. [A7](MIGRATION.md#a7--trustedorigins-becomes-embedurl)
- `logout(url)`: use `logout({ envId })`. [A5](MIGRATION.md#a5--logouturl-becomes-logout-envid-)
- `userKeyClaim`, `user_key_claim` and `attributes`.
  [A8](MIGRATION.md#a8--userkeyclaim-user_key_claim-and-attributes-are-removed)
- `permit.proxy` and its types. [A9](MIGRATION.md#a9--permitproxy-is-removed)
- `window._permit`, `permit.default`, `permit.LoginMethod` and `permit.ApproveError`.
  [C1](MIGRATION.md#c1--window_permit-is-gone), [C2](MIGRATION.md#c2--permitdefault-is-gone)
- The type names `LoginInterface` and `ApproveInterface`. [T1](MIGRATION.md#t1--type-names)
- Members of `permit.elements` that were never in the types, such as `me` and `isDev`.
  [A12](MIGRATION.md#a12--undocumented-members-are-gone)

### Added

- `mount()` shows an Element in a container of your page. After a `supportsPrivateBrowser` login it
  hands the Element its token each time its iframe loads.
- `elementUrl()` gives the address of an Element, for an iframe that you render yourself.
- `logout({ envId })` ends a session after a reload of the page.
  [A2](MIGRATION.md#a2--logout-is-true-only-when-permit-confirmed-it)
- `isConnected` is in the types, and is also `true` after a `supportsPrivateBrowser` login.
  [A4](MIGRATION.md#a4--isconnected-covers-every-login-method-and-is-read-only)
- An [API reference](https://permitio.github.io/permit-js/).

### Changed

- `login()` rejects at once when the page removes its hidden iframe. It waited for its time limit.
  [E1](MIGRATION.md#e1--login-rejects-with-an-elementserror)

## [0.8.0](https://github.com/permitio/permit-js/releases/tag/0.8.0) · 2026-12-25

### Before you upgrade

- Import from `@permitio/permit-js` only. The package has an `exports` map now, so imports of
  `@permitio/permit-js/dist/*` no longer resolve.
- The type declarations need TypeScript 4.5 or newer.
- `frontendOnly` login takes the environment's ID as `envId`, and refuses a key before any
  request.
- `login()` rejects when the login route's answer has no `url`, for every method that reads one.
- `login()` refuses a `permitApiUrl` that has a query or a fragment.
- `login()` and `logout()` take only http and https addresses, and paths on the page's origin. This
  covers `loginUrl`, `elementIframeUrl`, the argument of `logout()` and the address that a login
  route answers with. `logout()` as a click handler gets the event as its argument and refuses it:
  use `() => permit.elements.logout()`.
- After a `supportsPrivateBrowser` login, `logout()` ends the delivery of a token to every Element on
  the page. Call it when the user signs out, not when you remove one of several Elements, for
  example in the cleanup of a React effect.
- Upgrade every bundle on a page together. Bundles share a login only when they have the same
  version of the SDK, so `logout()` in one bundle doesn't end the login of a bundle that has
  another version. Before, every bundle used the copy that loaded first.
- `permit.proxy` sends no requests. Its service no longer exists, so every call is rejected.
- TypeScript: `window._permit` is no longer declared, use the import. An object typed as
  `typeof permit`, such as a test double, also needs `default`, `LoginMethod` and `ApproveError`.

### Added

- An ES module build next to the CommonJS one, each with its own type declarations.
  `import permit from '@permitio/permit-js'` gives the SDK itself in native ES modules too.
  Code that uses `permit.default`, `permit.LoginMethod` or `permit.ApproveError` keeps working
  until 1.0.
- The types `LoginOptions` and `ApproveOptions`, other names for `LoginInterface` and
  `ApproveInterface`.

### Changed

- The package has no runtime dependencies. Axios and Ky are gone.
- `login()` gives the login page up to 10 seconds, instead of 3 seconds. When the page has
  loaded and does not answer, `login()` rejects 3 seconds later.
- Each request uses only the credentials of its own call. The SDK does not log failed requests.
- A refused `frontendOnly` login reports the reason that Permit gives.
- After a `supportsPrivateBrowser` login, the next `login()` with the same `elementIframeUrl`
  replaces a token that is still on its way to the Element. Two Elements with a login each both get
  their token, as before.
- When the page does not have the iframe of `elementIframeUrl`, the SDK writes one console warning
  after about 20 seconds, instead of an info line for each try. It still looks for the iframe until
  it is there.
- A second `login()` while the page is connected still resolves `true` without a request. It now
  writes a console warning, once per page, instead of an info line for each call.
- The build is ES2020 code that also uses `String.prototype.replaceAll`. The build of 0.7.0 was
  ES2015.
- Importing the SDK outside a browser no longer writes a warning.

### Fixed

- `approve()` settles within 10 seconds, also when the body of the answer stalls.
- `permitApiUrl` can end with a `/`.
- An Element that loads slowly gets its token: the SDK sends it for up to 30 seconds after it has
  found the iframe, instead of 8 seconds.
- The `tenant` of a cookie login reaches the login route when `loginUrl` has a `#` part too.
- `logout()` removes its hidden iframe after 10 seconds at the latest. A logout request that is
  still open then is cancelled. Before, the iframe could stay in the page.

### Deprecated

1.0 removes these. Each writes one console warning per page when you use it. The
[migration guide](MIGRATION.md) says what to do instead.

- `permit.proxy`
- `userKeyClaim` in `login()`
- `user_key_claim` in `approve()`
- `attributes` in `approve()`, deprecated since 0.7.0

1.0 removes these too, without a console warning in 0.8. You can change them now.

- `permit.default`, `permit.LoginMethod`, `permit.ApproveError` and `window._permit`: use the import
- the types `LoginInterface` and `ApproveInterface`: use `LoginOptions` and `ApproveOptions`
- the types of `permit.proxy`

1.0 replaces these. Only the types mark them, because their replacements come with 1.0.

- `elementIframeUrl` in `login()`
- `trustedOrigins` in `login()`
- the address in `logout(logoutUrl)`

Thanks to [@obsd](https://github.com/obsd) for
[#12](https://github.com/permitio/permit-js/pull/12) and
[#21](https://github.com/permitio/permit-js/pull/21).

## [0.7.0](https://github.com/permitio/permit-js/releases/tag/0.7.0) · 2026-11-12

- `permit.elements.approve()` reports HTTP failures through `ApproveError`. Read `status`
  and `detail` when present. An absent status can mean the request reached the server but
  its response was lost. Check the invitation state before retrying.
- `ApproveInterface.attributes` is deprecated. Set user attributes from your backend.

## [0.6.0](https://github.com/permitio/permit-js/releases/tag/0.6.0) · 2026-10-30

- Login checks the iframe window and embed origin, and times out when the frame does not reply.
  Self-hosted deployments should pass `permitApiUrl`. `approve()` takes environment IDs only.
- Login and logout calls run in order. Logout uses the origin that answered the login.

## [0.5.4](https://www.npmjs.com/package/@permitio/permit-js/v/0.5.4) · 2025-04-17

- Bearer, header and `frontendOnly` login work again: the login iframe loads the URL that the
  backend returned. Thanks to
  [@arsenehakobian](https://github.com/permitio/permit-js/pull/20).

## [0.5.3](https://github.com/permitio/permit-js/releases/tag/0.5.3) · 2025-04-16

- The source has the login fix described under 0.5.4, but the npm package has the same build as
  0.5.2. Bearer, header and `frontendOnly` login don't work in it.

## [0.5.2](https://github.com/permitio/permit-js/releases/tag/0.5.2) · 2025-02-26

- This tag points to the same source commit as 0.4.8, and its npm package is built from it.
  Unlike the npm package of 0.4.8, it has `supportsPrivateBrowser` login, and cookie login works
  without a `tenant`.
- Bearer, header and `frontendOnly` login don't work in this version. 0.5.4 fixes them.

## [0.5.1](https://www.npmjs.com/package/@permitio/permit-js/v/0.5.1) · 2024-04-10

- `permit.proxy` uses Ky. 0.5.0 used Axios for it without declaring the dependency.
- Its code is that of commit
  [`e987f34`](https://github.com/permitio/permit-js/commit/e987f345aa91844f4cba87b816a783de40d9fed2),
  which is not on `main`.

## [0.4.8](https://github.com/permitio/permit-js/releases/tag/0.4.8) · 2025-02-26

- The source adds `supportsPrivateBrowser` login for users who block third-party cookies.
  The npm package was built from older code and doesn't have it. The one of 0.5.2 does.
  Thanks to [@shuvyA](https://github.com/permitio/permit-js/pull/19).

## [0.4.7](https://github.com/permitio/permit-js/releases/tag/0.4.7) · 2024-10-14

- Updated Axios and Ky. Thanks to [@danyi1212](https://github.com/permitio/permit-js/pull/16).
