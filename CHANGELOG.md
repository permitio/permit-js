# Changelog

This log covers the [GitHub releases](https://github.com/permitio/permit-js/releases) of
`@permitio/permit-js`.

## [0.7.0](https://github.com/permitio/permit-js/releases/tag/0.7.0) · 2026-11-12

- `permit.elements.approve()` reports HTTP failures through `ApproveError`. Read `status`
  and `detail` when present. An absent status can mean the request reached the server but
  its response was lost. Check the invitation state before retrying.
- `ApproveInterface.attributes` is deprecated. Set user attributes from your backend.

## [0.6.0](https://github.com/permitio/permit-js/releases/tag/0.6.0) · 2026-10-30

- Login checks the iframe window and embed origin, validates environment IDs and times out
  when the frame does not reply. Self-hosted deployments should pass `permitApiUrl`.
- Login and logout calls run in order. Logout uses the origin that answered the login.

## [0.5.3](https://github.com/permitio/permit-js/releases/tag/0.5.3) · 2025-04-16

- Preserve the login URL returned by the backend for non-cookie methods.
  Thanks to [@lupin1908](https://github.com/permitio/permit-js/pull/20).

## [0.5.2](https://github.com/permitio/permit-js/releases/tag/0.5.2) · 2025-02-26

- This tag points to the same source commit as 0.4.8.

## [0.4.8](https://github.com/permitio/permit-js/releases/tag/0.4.8) · 2025-02-26

- Added `supportsPrivateBrowser` login for users who block third-party cookies.
  Thanks to [@shuvyA](https://github.com/permitio/permit-js/pull/19).

## [0.4.7](https://github.com/permitio/permit-js/releases/tag/0.4.7) · 2024-10-14

- Updated Axios and Ky. Thanks to [@danyi1212](https://github.com/permitio/permit-js/pull/16).
