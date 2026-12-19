# Studyworks development and preview checks

> **Living** · Last verified 2026-12-18

## Start from the repository

Use the local development project with the Git root as primary folder. Start one
chat per outcome. Read AGENTS.md and the relevant docs. Use Node 22 and npm ci
in a clean worktree. Run npm run test:e2e:install once if Chromium is missing.
Use GitHub for code and checks, Vercel for deployments, and studyworks-dev for
synthetic fixtures. Keep business records and private support requests outside Git.

## Check the change

1. Reproduce the issue with synthetic data. Run focused tests, then npm run lint,
   npm run typecheck and npm run test:unit. CI also runs SQL regressions, content
   checks, the authorization inventory and npm run build.
2. Run npm run test:preview for a local phone and desktop login check. Ensure
   port 3000 is free or serving this checkout. Use only development settings.
   For a full role check use CI, which runs setup, anonymous, student, teacher
   and admin projects against a local server backed by studyworks-dev.
3. Push the feature branch and open a PR targeting main. Check both CI jobs
   and inspect the browser totals. Fork and Dependabot runs omit the job that
   requires secrets. A skipped job leaves role coverage unverified. For a missing
   environment check the three E2E secrets in GitHub Actions against
   [development data seeding](dev-data-seeding.md). Never print their values.
   Keep failure traces local because they may include authenticated requests.
4. Find the Vercel **Preview** deployment for the exact head commit. Check Ready
   status and the branch environment before testing. For an accessible preview run
   `E2E_BASE_URL=https://<deployment-host> npm run test:preview` with the actual
   HTTPS origin. For a protected preview use an authorized browser session or
   Vercel's authenticated fetch. A fetch verifies HTTP content only. Keep protection
   enabled and report any browser checks that could not run.
5. Exercise the changed path and one relevant failure case with synthetic accounts.
   Check desktop, phone, keyboard and the browser console for UI work. Never point
   write tests at production. Treat email, payments and other integrations as live
   unless verified isolated. Report the exact checks and unresolved risks.

## Release only with authorization

Confirm the reviewed commit still matches the PR head and all relevant checks
passed. After an authorized merge verify the production deployment, the affected
flow and runtime errors. Stop on unexpected writes, permission errors or broken
flows. Identify the last healthy deployment and propose rollback separately from
any database recovery. Keep secrets, traces and personal data out of the PR.
