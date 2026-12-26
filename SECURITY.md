# Security policy

## Report privately

Use [Report a vulnerability](https://github.com/permitio/permit-js/security/advisories/new)
to contact the maintainers privately about the Elements SDK, `@permitio/permit-js`. If that option
is unavailable, email [support@permit.io](mailto:support@permit.io) to arrange a private report.
Keep details out of public issues, pull requests and discussions.

Include the SDK version, browser and version, login method, deployment type, and steps to
reproduce with a test account. Describe what you expected and what you observed. Remove API
keys, cookies, tokens, invitation codes, user information and customer identifiers from every
example, screenshot and log.

The maintainers answer a report within 7 days. They confirm the impact privately, and release a
fix or publish an advisory within 90 days of the report. They coordinate the disclosure date with
you. Please keep the details private until that date.

## Supported versions

| Version | Supported |
| --- | --- |
| 1.x, the latest minor version | Yes |
| < 1.0 | No |

Fixes go to a new version of the supported line on
[npm](https://www.npmjs.com/package/@permitio/permit-js). If you use an older version, name it in
your report and say whether the issue is still there in the latest version.

## Scope

This policy covers the `@permitio/permit-js` package, the code in this repository. Use the same
form for an issue in the Permit cloud service (the Permit API, the Permit app and Elements), and
when you are not sure where the issue is. A fix in the cloud service is deployed there and needs
no new version of this package. The maintainers tell you in the report when it is live.

## Verify a release

Every version since 0.6.0 is published from this repository's workflow
`.github/workflows/js_sdk_publish.yaml` with npm [trusted publishing][trusted], which uses no npm
token. npm records a [provenance attestation][provenance] for each of them. In a project that has
the package installed, check the attestations of the installed packages, and that this package has
one:

```sh
npm audit signatures
npm view @permitio/permit-js@1.0.1 dist.attestations
```

From 0.8.0, the workflow also attests the package archive on GitHub. With the GitHub CLI, check
that an archive came from it:

```sh
npm pack @permitio/permit-js@1.0.1
gh attestation verify permitio-permit-js-1.0.1.tgz --repo permitio/permit-js \
  --signer-workflow permitio/permit-js/.github/workflows/js_sdk_publish.yaml
```

The command fails if the workflow did not attest exactly this file.

## Use the SDK securely

- Keep the Permit API key on your server. This package never needs it.
- Let your login route decide who the user is from your own session, and check that the user may
  open the requested tenant.
- Set `permitApiUrl` and `embedUrl` only to a deployment that you control. Credentials go there.
- Call `logout()` when your user signs out. This package keeps nothing in the browser's storage. It
  holds the token of a `supportsPrivateBrowser` login in memory until `logout()` or the next login.
- Set `frame-ancestors` in the Content-Security-Policy of your pages, so that no other site can
  frame them.

[trusted]: https://docs.npmjs.com/trusted-publishers
[provenance]: https://docs.npmjs.com/generating-provenance-statements
