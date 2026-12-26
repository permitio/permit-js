---
name: permit-js-1-migration
description: >-
  Use when an application moves from the Elements SDK (@permitio/permit-js) 0.x to 1.0, or when its
  Permit Elements logins, logouts, type check or test stand-ins fail after that upgrade.
---

# Migrate an application to @permitio/permit-js 1.0

`MIGRATION.md` describes each change under an id such as A1, with the code before and after. It is
in the installed package, `node_modules/@permitio/permit-js/MIGRATION.md`, and
[on GitHub](https://github.com/permitio/permit-js/blob/main/MIGRATION.md), where it can have later
additions.

`@permitio/permit-js` shows Permit Elements in a page. `permitio` and `permit-fe-sdk` are other
packages: leave them as they are.

## 1. Find the old code

In a repository with several apps, first list those that use the package:
`rg -l '@permitio/permit-js' -g package.json`. Then search all of each app before you change it: its
pages, its server, tests, mocks and stand-ins for Permit, documents, and the settings of the package
manager.

```sh
rg -n 'permit-js' .                                    # C4
rg -n '\b_permit\b' .                                  # C1
rg -n '\.login\(' .                                    # A1, A3, A10, E3
rg -n '\.logout\(' .                                   # A2, A5
rg -n '\.approve\(|ApproveError' .                     # E2, T3, T5
rg -n 'typeof \w+ [!=]==? .string|\bas string\b' .    # E1
rg -n '(user|tenant) not found|forbidden access' -i .  # E1
rg -n 'loginAs|login_as|redirect' -i .                 # W2, W3
rg -n 'permitApiUrl|embed\.permit\.io' .               # A11, C3, C5, W3
rg -n 'envId|environment_?id' -i .                     # A11
rg -n 'isConnected' .                                  # A4
rg -n 'elements\.(me|isDev|help|config|loginWithAjax)' . # A12
rg -n 'elementIframeUrl|elementsToken' .               # A6
rg -n 'trustedOrigins' .                               # A7
rg -n 'userKeyClaim|user_key_claim' .                  # A8, W1
rg -n '\.proxy\b|getProxy' .                           # A9
rg -n 'auth/logout|login_elements|success: ?true' .    # W4
rg -n '\.default\b' .                                  # C2
rg -n 'LoginInterface|ApproveInterface|FoAzInterface' . # T1
rg -n 'LoginMethod\.' .                                # T2, T4
```

`rg` skips hidden files. Repeat the first search with `--hidden` for files such as `.yarnrc.yml`,
`.pnpmfile.cjs` and those in `.storybook`, and the search for addresses for `.env.example`. An
override can name only an old dependency of the package, not the package itself (C4):

```sh
rg -n --hidden '\b(axios|ky)\b' . -g package.json -g pnpm-workspace.yaml -g '.pnpmfile.*' \
  -g .yarnrc.yml
```

A match can belong to another package: `trustedOrigins`, for example, is an option of other
libraries too. And a wrapper or a mock can hide a call. So follow each import of
`@permitio/permit-js` to the code that uses it, and read the error handler of each `login()`,
whatever it looks like.

## 2. Change it

1. Install 1.0.1 or later with the package manager of the project, pinned as its other packages are,
   and update the lockfile. It needs TypeScript 4.3 or newer. 1.0.0 needs TypeScript 4.5, and
   webpack 4 and Create React App 4 can't build it. Delete overrides for the old dependencies of the
   package (C4). If a rule about the age of releases refuses the version, exempt exactly this one
   and tell the owner. Don't turn the rule off. pnpm can ask to approve the skills of the package:
   the upgrade works without that.
2. Read the first part of the guide, "Changes that TypeScript does not find", to its end, also the
   entries without a match. Then read the entry of each other match.
3. Run the type check and fix what it reports. It misses a removed option that comes from a variable
   or a spread, so follow the options of each call to where they are built (A6, A7, A8, C3, E3, T4).
4. Go through the matches again, one entry at a time. For each `login()` find out when it runs. It
   should run when the user signs in or changes the tenant, not for each element or render. An app
   that shows one element at a time, in its own iframe, can log in when it opens one. React's
   `StrictMode` runs an effect twice in development, so two logins there are no mistake.
5. Remove what only worked around 0.x, such as a queue for logins or a note about a slow `logout()`.
   Update documents, comments and code samples in strings: no check reads them.

Use the 1.0 calls directly. Don't add a wrapper that keeps an old option, name or error string. A
function of the app that logs in once for the page is no such wrapper. Keep the login method and the
login route of the app. Keep an iframe of its own unless the login method is
`supportsPrivateBrowser`.

Three things need the owner of the app. Do the part that needs no answer, and put the question in
the report, not only in a comment:

| When | Do | Tell or ask the owner |
| --- | --- | --- |
| `userKeyClaim` or `user_key_claim` names another claim than `sub` (A8) | Delete the option | The environment's JWKS settings must name this claim before the upgrade goes live. Say it when `login()` and `approve()` used different claims |
| `envId` is a key, and the id isn't in the project (A11) | Leave the key, with a comment. Never put in an id that you made up, or that of another environment | Which id it is. Until then each call for this environment is refused |
| `permit.proxy` is used, and no route of the app gives the same data with the same permission check (A9) | Remove the call, which already failed in 0.x | Where the data should come from |

## 3. Find what is missing

The searches find old code. They can't find a call that was never there, and the type check and the
tests pass without it. So answer each question from the code of the app, with the file and the line,
and fix the app where the answer is another one.

| | Question | Answer in 1.0 |
| --- | --- | --- |
| 1 | Where does the app sign its user out, or delete the account? Search for `sign_?out`, `log_?out` and `delete`. | Each place calls `logout()`, waits for it, and then ends the app's own session, also when `logout()` gives `false` or rejects (A2) |
| 2 | Where does each of these places get `envId` and the addresses? | From something that is there after a reload, and when the other data of the page didn't load (A2, C3). It is the environment of `login()` and of the elements (A11) |
| 3 | What does the login route do when `loginAs` answers an `error` and no `token`? | It passes the `redirect_url` on (W2) |
| 4 | What does each address setting fall back to? | `embedUrl` to nothing. A fallback to `https://embed.permit.io` hides a mistake (C3) |
| 5 | What does the user read when `login()` rejects with a code that the app doesn't name? | A text of the app, never `message` (E1) |
| 6 | What does the app remember about its login? | It clears that before each `login()` and sets it after the login succeeded. It starts no login once the user is signing out (A1) |
| 7 | Which test runs the real package, not a mock? | One that logs in and out against a stand-in, in a real browser (W4). If there is none, say so in the report |

A unit test that mocks the package still tests 0.x and stays green. Give each mock the type
`Elements['login']` or `Elements['logout']`, so that the type check compares it with 1.0. The type
doesn't say how a call behaves, so make the mock do what 1.0 does:

- Each `login()` logs in, also while the page is connected. A mock with
  `if (isConnected) return true` hides an app that logs in too often.
- `isConnected` is `false` while `login()` runs, and after it failed.
- A refused `login()` rejects with an `ElementsError`.
- `logout()` without `envId` gives `false` when this page didn't log in.

## 4. Check it

Run the type check, the build and the tests of the project. Search again: what is left of the old
names must have a reason.

Then try it in a browser, with a test environment or a stand-in for Permit (W4):

| Do | Expect |
| --- | --- |
| Sign in and open two elements | Both show, after one login |
| Change the tenant | The data of the new tenant, without a `logout()` |
| Reload, then sign out | `logout()` resolves `true`, and the user is signed out of the app |
| Sign out while Permit doesn't answer | The user is signed out of the app after 10 seconds, or later when a login was still running |
| Log in as a user that Permit refuses | A text of the app, and no element |

Report, for each app:

- the ids you applied, and the ids that didn't apply
- the answers of section 3
- what you tried in a browser, with an environment or a stand-in, and what you couldn't check
- the questions for the owner
