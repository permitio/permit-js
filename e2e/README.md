# Browser tests

These tests load the built package into the page of a customer's app and use it there, in
Chromium, Firefox and WebKit.

```sh
pnpm build
pnpm exec playwright install --only-shell chromium firefox webkit
pnpm test:e2e
```

`pnpm test:e2e --project=webkit login` runs the login tests in one browser. The tests need
`openssl`, which makes a certificate for each run.

- [`stand-in.ts`](stand-in.ts) answers for the customer's app, for Permit and for a foreign site.
  Its answers are copies of Permit's, so a change in Permit's API does not fail a test here.
- A browser reaches only the stand-in. A test fails when a page asks for anything that neither the
  stand-in nor the test answers, when an error goes uncaught, and when a token, a JWT or a header
  value is printed.
- The page's clock stands still until a test moves it (`page.clock`), so no test waits for a time
  limit.
- `session.spec.ts` and `old-versions/` need a browser that keeps a cookie from a frame of another
  site. WebKit does that only on macOS 26 and newer.

## Older versions

Permit's logout page has to work for the versions on npm too. When that page changes, change its
copy in `stand-in.ts` and run this by hand. It gets the older versions from npm.

```sh
pnpm exec playwright test --config e2e/old-versions
```
