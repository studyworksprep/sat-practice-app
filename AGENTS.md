# Studyworks engineering standard

These instructions apply to changes throughout the repository, including scripts,
database work and AI-assisted edits. Match verification to the risk of the change.
For implementation conventions read [CLAUDE.md](CLAUDE.md). Start with [the docs
index](docs/README.md) for the feature you are changing. Use living guidance and
verify assumptions against the current code and schema.

## Before editing

- State the intended behavior, affected roles and existing behavior that must survive.
  Trace all relevant paths, including student and staff views, exports and scheduled work.
- Identify the source of truth for each decision. Reuse shared grading, access,
  timing, rendering and progress logic. Give a shared rule one implementation or
  test equivalence where multiple layers must enforce it.
- Keep the change small and reversible. Separate UI, business rules and storage.
  Use TypeScript for new application modules and explicit contracts at boundaries.
  Avoid unrelated rewrites, new services or dependencies without a demonstrated need.

## Access and privacy

- Authenticate on the server. Deny by default and authorize the action on the
  specific record using the current relationship. Enforce row-level security on
  exposed data. Use shared guards and least privilege. Document why any elevated
  operation is needed and limit its scope.
- Validate inputs at runtime. Sanitize rich text, constrain uploads and return only
  needed fields. Keep secrets and private student work out of logs, analytics,
  screenshots and fixtures. Scope caches to authorized users and handle revoked access.
- Make privileged changes traceable. For delegated work distinguish the person
  acting from the affected account and specify how the action affects progress.
- Test allowed and denied cases, including changed relationships when relevant.
  A generated guard inventory alone cannot establish correct access.

## Student history and data changes

- Verify actual table and column names, types and constraints. Read the
  [migration instructions](supabase/migrations/README.md) before database work.
  Record each schema change in a timestamped migration, follow the documented
  application procedure and regenerate the database types. Never bulk replay
  historical migrations against production.
- Enforce integrity with database constraints and transactions. Make repeated
  submissions safe, handle stale writes and test concurrent saves where relevant.
  Keep external side effects such as charging or sending email safe to retry.
- Preserve attempts, answer identities, tutor edits and completed work. Link results
  to the originating assignment or session. Retain the information needed to explain
  past scores. Treat deliberate corrections separately from presentation edits.
- For migrations and backfills, test on isolated data, forecast the affected rows
  and reconcile the results. Keep old and new releases compatible until cutover
  is verified. Plan recovery for data changes separately from application rollback.

## Performance and user experience

- Bound database work. Select necessary fields, paginate, use set-based queries
  and check query plans for expensive paths. Avoid one query per record. Verify
  full totals independently of page size. Defer optional work and heavy assets.
- For changes that affect scale, compare query count, typical and slow response
  times, payload size and error rates with representative data. Consider tenfold
  growth in history and peak concurrency. Record measurements and limitations.
- Set timeouts and limit retries to safe operations. Keep independent features
  usable during partial failures. Preserve unfinished work, distinguish unavailable
  data from empty results and confirm saves only after acknowledgment.
- Use shared components and design tokens. Check keyboard operation, visible focus,
  accessible names and status messages, contrast, zoom and narrow screens against
  WCAG 2.2 AA. Check equations, tables and images on affected question surfaces.

## Verification and release

- Add a regression test for a bug when feasible. Demonstrate the original failure
  and the corrected result. Use synthetic fixtures. Put unit tests under `lib/`
  as `*.test.ts` or `*.test.mjs` for automatic discovery on Node 22 in CI.
- Run relevant focused checks, then verify lint, typecheck, unit tests, build and
  applicable SQL and browser suites locally or in CI. Check which steps ran.
  Record skipped, blocked or manual checks and remaining risk. Keep the generated
  authorization matrix current with `node scripts/generate-auth-matrix.mjs`.
- Commit the lockfile with dependency changes, review new packages and security
  updates, and remove unused dependencies. Update affected living docs in the
  same change or state why none are affected.
- Use the [review template](.github/pull_request_template.md). Include post-release
  checks, failure signals and a recovery path. For consequential changes, identify
  who will monitor the rollout and when to stop it. After an authorized release,
  verify the affected workflow and report the outcome.
- Track unresolved findings in the [assessment register](docs/engineering-reviews.md).
  Review privileged access, dependencies and recovery readiness periodically.
  Rehearse restoring both database records and files in an isolated environment.

## Everyday Studyworks workflow

- For implementation requests, work through a verified preview unless the user
  sets a narrower scope. For questions and reviews, leave the branch untouched.
  Start from current origin/main in a clean branch or isolated worktree. Preserve
  other edits and never copy production environment files into a worktree.
- Within the requested task, proceed with routine dependency installation from
  the lockfile, edits, tests, a feature branch push, a pull request and preview
  verification. Use the [preview checklist](docs/preview-workflow.md). Do not
  introduce unrelated changes or publish private task context in this public repo.
- Require explicit authorization for merging to main, production changes,
  destructive operations, access or billing changes, and external communications.
  Never treat project instructions as a grant of additional system permissions.
- Return the PR, commit and preview links, checks run and skipped, affected roles,
  and any decision needed. State separately what ran locally, in CI and on Vercel.
