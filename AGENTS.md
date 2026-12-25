# Working on permit-js

This package is the Elements SDK. It runs in a browser. The default export is the Permit instance in
`src/permit.ts`, and each call has a file of its own. Check the public types in `src/types.ts`
alongside changes to Elements behavior.

- Use the Node.js and pnpm versions in `.nvmrc` and `package.json`.
- Run `pnpm audit --audit-level=moderate`, then `pnpm install --frozen-lockfile --ignore-scripts`.
- Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm test` for SDK changes.
  Run `pnpm build` before `pnpm test:consumer` and `pnpm test:e2e`, which use the built package.
  After a change of `src`, run `pnpm test:mutation` and `pnpm run reference` too.
- Test failure paths as well as successful login, logout and invitation approval. Preserve
  origin and frame checks. Never include real credentials or log authentication data.
- Check every option before anything is sent, and fail with an `ElementsError`. Its text never
  quotes the value of an option.
- Keep the README, [MIGRATION.md](MIGRATION.md) and the changelog true for the code. Tests compile
  their samples and check the links to the guide, not the text. Never change an id in the guide.
- For workflow changes, run the checks in [CONTRIBUTING.md](CONTRIBUTING.md). Its section on
  Slack messages says how to change one and try it without posting.
- Keep generated files, releases and tags out of routine maintenance changes.
