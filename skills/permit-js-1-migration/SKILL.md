---
name: permit-js-1-migration
description: >-
  Upgrade an application from the Elements SDK (@permitio/permit-js) 0.x to 1.0: login and logout,
  private browser logins, error handling, removed options and types, and test stand-ins.
---

# Migrate an application to @permitio/permit-js 1.0

`MIGRATION.md` describes each change under an id such as A1, with the code before and after. It is
in the installed package, `node_modules/@permitio/permit-js/MIGRATION.md`, and
[on GitHub](https://github.com/permitio/permit-js/blob/main/MIGRATION.md).

`@permitio/permit-js` shows Permit Elements in a page. `permitio` and `permit-fe-sdk` are other
packages: leave them as they are.

## 1. Find the old code

Search the whole repository before you change it: the app, its server, tests, mocks and stand-ins
for Permit, documents, and the settings of the package manager.

```sh
rg -n 'permit-js' .                                    # C4
rg -n '\b_permit\b' .                                  # C1
rg -n '\.login\(' .                                    # A1, A3, A10, E3
rg -n '\.logout\(' .                                   # A2, A5
rg -n '\.approve\(|ApproveError' .                     # E2, T3, T5
rg -n 'typeof \w+ === .string|(User|Tenant) not found' . # E1
rg -n 'loginAs|login_as|redirect_?url' -i .            # W2
rg -n 'permitApiUrl' .                                 # C3, C5, W3
rg -n 'envId' .                                        # A11
rg -n 'isConnected' .                                  # A4
rg -n 'elements\.(me|isDev|help|config|loginWithAjax)' . # A12
rg -n 'elementIframeUrl|elementsToken' .               # A6
rg -n 'trustedOrigins' .                               # A7
rg -n 'userKeyClaim|user_key_claim' .                  # A8, W1
rg -n '\.proxy\b|getProxy' .                           # A9
rg -n 'auth/logout|login_elements|success: ?true' .    # W4
rg -n 'permit\.(default|LoginMethod|ApproveError)' .   # C2
rg -n 'LoginInterface|ApproveInterface|FoAzInterface' . # T1
rg -n 'LoginMethod\.' .                                # T2, T4
```

`rg` skips hidden files. Repeat the first search with `--hidden` for files such as `.yarnrc.yml`,
`.pnpmfile.cjs` and those in `.storybook`.

A match can belong to another package: `trustedOrigins`, for example, is an option of other
libraries too. And a wrapper or a mock can hide a call. So follow each import of
`@permitio/permit-js` to the code that uses it, error handlers included.

## 2. Change it

1. Install 1.0 with the package manager of the project, and update the lockfile. Delete overrides
   for the old dependencies of the package (C4).
2. Read the entry of each match. Read A1, A2, A3 and E1 in any case: the type check doesn't find
   them.
3. Run the type check and fix what it reports. It misses a removed option that comes from a variable
   or a spread, so follow the options of each call to where they are built (A6, A7, A8, T4).
4. Go through the matches again, one entry at a time. For each `login()` find out when it runs. It
   should run when the user signs in or changes the tenant, not for each element or render.

Use the 1.0 calls directly. Don't add a wrapper that keeps an old option, name or error string. Keep
the login method and the login route of the app. Keep an iframe of its own unless the login method
is `supportsPrivateBrowser`.

Ask the owner of the app instead of guessing when:

- `userKeyClaim` or `user_key_claim` names another claim than `sub`: the environment's JWKS settings
  must name it before the upgrade goes live (A8).
- `envId` is a key and the id isn't in the project (A11).
- code uses `permit.proxy` (A9).

## 3. Check it

- Run the type check, the build and the tests of the project.
- Search again. What is left of the old names must have a reason.
- Try it in a browser, or say that you didn't: sign in, open two elements, change the tenant, reload,
  sign out, and a login that Permit refuses.

Report the ids you applied, the ids that didn't apply, what you couldn't check, and the questions for
the owner.
