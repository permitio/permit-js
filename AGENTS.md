# Working on permit-js

This package runs in a browser. The default export is the Permit instance in `src/permit.ts`.
Check the public types in `src/types.ts` alongside changes to Elements behavior.

- Use the Node.js and pnpm versions in `.nvmrc` and `package.json`.
- Run `pnpm audit --audit-level=moderate`, then `pnpm install --frozen-lockfile --ignore-scripts`.
- Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm test` for SDK changes.
  Run `pnpm build` before `pnpm test:consumer` and `pnpm test:e2e`, which use the built package.
- Test failure paths as well as successful login, logout and invitation approval. Preserve
  origin and frame checks. Never include real credentials or log authentication data.
- For workflow changes, run the checks in [CONTRIBUTING.md](CONTRIBUTING.md). Its section on
  Slack messages says how to change one and try it without posting.
- Keep generated files, releases and tags out of routine maintenance changes.
