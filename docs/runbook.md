# Studyworks runbook

> **Status: Living document.** Last verified against code: 2026-07-12.
> Performance auditing section verified: 2026-10-29.
> Dashboard summary rollout instructions verified: 2026-10-31.
> Tutor reporting optimization instructions verified: 2026-10-31.
> ACT practice taxonomy rollout instructions verified: 2026-10-31.
> Assignment loading and test switcher verified against code: 2026-11-02.
> Tutor dashboard activity instructions verified: 2026-11-01.
> Sign in as section verified against code and studyworks-dev: 2026-12-07.
> Supabase request time limits section verified against code: 2026-12-09.

Short operational playbook. Expand as new scenarios come up.

## Tutor dashboard search and activity

The dashboard searches the visible roster on demand; it does not display student
cards before typing. Search matches name, email, or school, shows at most eight
clickable results, and supports arrow keys, Enter, and Escape. The full roster
remains available from its link.

Recent activity loads the latest 20 rows from each of four RLS-scoped sources
within 14 days: assignment completions, practice sessions, SAT test results, and
ACT test results. It merges these chronologically and initially displays 12
updates, with category filters and Show more. These are recent updates, not
cohort totals or accuracy trends. Assignment sessions collapse by student and
assignment; tutor-created synthetic sessions and test-section sessions are
excluded. Archived/deleted assignment work is excluded.

“Marked complete” describes the assignment flag, not proof of answered questions.
Question-set size is not an answer count. Completed tests show stored total or
composite scores when available and individual section scores, including partial
tests. Activity-source errors show an unavailable message while retaining search;
they must not be rendered as an empty feed. No new RPC or migration is required.

## Supabase request time limits

Every server-side Supabase client (`createClient` and
`createServiceClient` in `lib/supabase/server.ts`, the proxy's session
client, and the sign-in-as client) sends its requests through
`lib/supabase/timeout-fetch.ts`. Before it, nothing capped the HTTP
request itself, so a stalled connection held a page until Vercel's
300-second function limit (seen 2026-12-07 on /dashboard, /learn,
/tutor/roster and others, with no matching errors in Supabase).

- **Time limit per attempt:** 10s by default (the database's own
  statement timeout is 8s for `authenticated`), 5s in the proxy and
  sign-in-as client, 60s for storage. A query that passes its own
  `.abortSignal(...)` sets its own limit instead.
- **Retries:** GET and HEAD only, once, after 250ms, on a timeout, a
  network error or a 502/503/504. Writes, `rpc()` calls and auth token
  refreshes are never retried. postgrest-js still does its own read
  retries on network errors and 503/520; the wrapper leaves those to it.
- **When the proxy can't reach Supabase** (sign-in check, profile or
  subscription read), it answers 503 with `Retry-After: 5` (a short
  "try again" page, or JSON under `/api/`) instead of treating the user
  as signed out, practice-only or unsubscribed.
- **Tracing an incident:** search the Vercel logs for
  `"event":"supabase_fetch"`. Each line carries `label` (which client),
  `method`, `path`, `attempt`, `outcome` (`retry` / `gave_up`), `reason`
  (`timeout` / `network`) or `status`, and `ms`.

## Session checks and revoking access

The proxy checks the session before forwarding a request.

- Ordinary GET and HEAD requests verify the token signature locally
  using cached signing keys.
- Writes, sign-in-as requests, admin pages, admin and teacher APIs,
  individual student and session records under `/tutor`, and ACT
  attempt pages require a live check. Opening an ACT attempt can
  finalize an expired section.
- The proxy replaces incoming session markers. After a successful
  check the server verifies the signed claims. A refusal removes the
  forwarded session cookies and stays signed out downstream. Without
  a marker, the server asks the auth service directly.
- After a user passes the proxy's role gate or subscription gate, that
  gate is not looked up again for 30 seconds on that server instance
  (`lib/gate-passes.ts`). Refusals are never remembered.

What this means when you take access away:

- **Banning or deleting a user, or signing them out everywhere**, stops
  their writes and live-checked reads at once. Other reads can continue
  until their access
  token expires: one hour at most (the project's JWT expiry). The
  database always worked this way for direct reads. To cut reads off
  sooner, shorten the JWT expiry in the Supabase dashboard (Auth →
  Sessions); every user then refreshes more often.
- **A subscription that ends, or a role downgraded to practice-only**,
  can keep passing the proxy for up to 30 seconds. The tree layouts
  still read the role from the database on every page.
- **Rotating the JWT signing key**: keep the old key in the "previously
  used" state until tokens signed with it have expired (an hour), as
  Supabase's rotation flow does by default. Revoking it at once signs
  every user out.

The token does not carry the auth account's `created_at` or
confirmation fields. Code that needs them calls
`supabase.auth.getUser()` itself, as the subscribe page and checkout do
for the price that depends on the signup date.

## Investigating slow student and tutor pages

Measure an optimized build (`npm run build`, then `npm run start --
--hostname 127.0.0.1 --port 3100`). Dev compilation time is not a page
performance baseline. Authenticate the seeded development users with
the existing Playwright auth setup, then run with Node 22+:

```bash
E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test --project=setup
node --experimental-strip-types scripts/performance-audit.ts
```

The audit covers student dashboard, practice launchers (SAT/ACT),
history, review, assignments, lessons, notes, statistics, and tutor
dashboard, roster, student detail/statistics, assignments, builder and
cohort performance. It records TTFB, visible main-content readiness,
a two-second LCP snapshot, long tasks, known script body sizes and
runtime errors. The first navigation per route has a cold browser
cache; later navigations reuse it. Server/database caches are not reset.
Redirects, including streamed redirects, fail the sample rather than
measuring another page under the wrong label. No answers are submitted.

Options: `PERF_BASE_URL`, `PERF_SAMPLES` (default 3), `PERF_OUTPUT`
(default `tmp/performance/latest.json`), `PERF_STUDENT_STATE`,
`PERF_TUTOR_STATE`, `PERF_STUDENT_ID`, `PERF_FILTER` (route substring),
and `PERF_EXTRA_ROUTES` (JSON with optional `student` and `tutor` path
arrays). State files default to `tests/.auth/student.json` and
`tests/.auth/teacher.json`; the default student id is the dev seed's
student1. For local demo fixtures, use `PERF_DEMO=1`; this requires a
working service-role key and seeded demo accounts. Remote targets
require explicitly prepared storage-state files.

In production, every server request that opens a Supabase client
writes one `request_timing` line to the Vercel runtime logs
(`lib/api/request-timing.ts`): `path`, `queries` (Supabase calls made),
`db_ms` (their summed time; calls that ran side by side each count, so
it can exceed `total_ms`), `slowest` / `slowest_ms`, and `total_ms`.
The request proxy's own session and plan checks happen before this
count starts and are not in it.
Search the logs for `request_timing` plus a path to see where a slow
page spends its time. A page whose `slowest_ms` is most of its
`total_ms` has one bad query; check whether it reads a table without a
filter on that table's own indexed column. The row access policies run
per row before any join or JSON filter is applied, so such a read pays
for every row on the platform (the 2026-12 Assignments list did: 850 ms
for a tutor with one assignment).

Dynamic navigation uses the Next.js defaults. Practice actions
invalidate the dashboard, session lists or test lists when work starts,
pauses, resumes, finishes or is abandoned. Keep this work out of
per-answer saves. When adding another place that shows resumable
sessions, update `lib/practice/invalidate.ts` as well.

MathJax is loaded by the shared math renderer only when raw TeX/MathML
appears; baked SVG needs no client SDK. Desmos loads when a calculator
panel mounts. Plain dashboards and roster pages should request neither
SDK. Welcome-email checks run after the student response, and layout
reads overlap instead of forming a sequence. User-specific reads remain
RLS-scoped; shared tutor-existence checks use request-scoped React cache.

Compare several samples with the same fixtures and build mode. A
local development database does not represent a large production
roster; validate improvements against deployed traces and field
metrics before making production latency claims. See the
[2026-10-29 audit](performance-audit-2026-10-29.md) for measurements and
prioritized follow-ups.

### Dashboard summary rollout

Apply `supabase/migrations/20261031131201_dashboard_summaries.sql` through
Supabase MCP before deploying the dashboard-summary application change.
Do not use `db push`; see `supabase/migrations/README.md`. The two additive
functions are installed on development and production. The east production
rollout completed on 2026-10-31 (migration record `20261031133448`, PR #446).
New environments need the reviewed migration before the application release.

`get_act_student_dashboard_stats` replaces the ACT loader's three counts,
raw attempt-history download and dependent metadata query with one compact
RPC. Lifetime totals still count all visible attempts; category performance
uses the first answer per question within the 90-day window. Caller RLS
continues to determine which student/metadata rows a tutor can see.

`get_dashboard_recent_accuracy` replaces the dashboard's two capped recent
history downloads with counts for at most 20 completed sessions and ten
completed assignments. Session cards retain the latest answer in that
session. Assignment cards use the latest answer linked to that assignment.
Unlinked historical ACT rows retain a date-based fallback.
Unlike the old globally capped history slices, older displayed work keeps
its accuracy even when unrelated newer answers exceed the row limit.
The function is restricted to the student's own items and is not a tutor
reporting API. Both functions are `SECURITY INVOKER`, have a fixed empty
search path and are executable by `authenticated`, not `anon`.

CI runs `tests/sql/dashboard-summaries.sql` on a disposable PostgreSQL 17
database. The fixture checks large histories, retries, unknown/hidden ACT
metadata, completed/deleted assignments, authorized tutor reads, cross-user
denial and request-size bounds. To run it manually, use an empty disposable
database with `psql -v ON_ERROR_STOP=1 -f tests/sql/dashboard-summaries.sql`.
Do not run this fixture against a Supabase project or any populated database.

### Tutor roster mastery

`supabase/migrations/20261031143042_roster_mastery_batch.sql` preserves
`get_roster_skill_trend`'s signature, execute grants and caller RLS. It reads
eligible history once for ordinary rosters, calculates the current and
prior aggregates together, and uses the existing mastery-score/weight
functions. First answers, hint weighting, recency bonuses, date cutoffs,
duplicate roster inputs and current test-type behavior stay unchanged.

Some legacy histories contain conflicting first answers at identical
timestamps. Those students retain the previous `get_skill_mastery_asof`
calculation so a different global sort cannot change the displayed scores.
A read-only comparison on the twenty most active production students
returned the same 29 skill summaries before rollout.

The migration is installed on development and east production following
the merge of PR #447 on 2026-10-31. A production demo tutor's six-student
roster returned 29 skill rows successfully after rollout. New environments
need the reviewed file applied through Supabase MCP; do not use `db push`.
Existing application versions continue to work because the RPC contract
does not change.

CI compares the batched function with frozen production definitions using
`tests/sql/roster-mastery.sql` in a disposable PostgreSQL database. Tests
cover conflicting timestamp ties, hints, retries, recency/date boundaries,
empty/duplicate rosters, grants and caller visibility.

### ACT practice picker taxonomy

Apply `supabase/migrations/20261031165829_act_practice_taxonomy.sql` through
Supabase MCP before deploying the ACT picker application change. The view
is installed on `studyworks-dev` for preview verification; production
requires the reviewed migration before releasing this change.

`act_practice_taxonomy` groups question counts by section, category and
subcategory. It uses the same `is_broken = false AND deleted_at IS NULL`
predicate as the previous launcher and applies the caller's underlying
question RLS with `security_invoker = true`. Only `authenticated` has
SELECT access; the application uses its existing user-scoped client.
It is an ordinary view, so imports, flags and retirements affect counts
immediately without cache invalidation.

The launcher reads summary groups instead of downloading every question's
metadata and loads the independent ACT resume card concurrently. It still
paginates the summaries with a stable order if taxonomy groups exceed the
API row cap. Canonical section order and parent/child counts are preserved;
equal-size categories and subcategories now use alphabetical tie ordering.
The production bank measured on 2026-10-31 has 1,862 visible questions in
23 groups; that measures row reduction, not overall page-load improvement.

CI runs `tests/sql/act-practice-taxonomy.sql` on an empty disposable
PostgreSQL 17 database. It checks large counts, broken/retired questions,
nullable labels, caller-specific RLS, anonymous denial, read-only grants
and fresh counts after retirement. Never run this fixture on a Supabase
project or populated database.

### Assignment builder and visible test selection

The default SAT assignment builder skips ACT question/form reads. Selecting
ACT calls the tutor-only `catalog-actions.ts` Server Action using the current
user's RLS-scoped client. The result is retained only in that mounted form;
rapid switches share the pending request and later switches reuse its result.
Loading and retry states keep ACT submission disabled until options are ready.
Titles, recipients and other form details survive switching tests.

ACT templates load their catalog during server rendering so saved categories
and difficulties are available to the initial form state. All questions are
still paginated before form assessment; format/ordinal validation, category
counts, names and section order match the previous builder. This change
requires no database migration. It defers ACT work on SAT visits rather than
claiming that ACT catalog loading itself is faster.

The shared `TestTypeSwitcher` labels SAT/ACT selection and uses 44-pixel
controls with a high-contrast selected state. Student practice, practice tests
and history retain URL-based links. Tutor assignments use native radios above
the template shelf, preserving keyboard control and the submitted `test_type`.
Unit catalog parity tests and student/tutor browser regressions cover these
flows, including failed loads and retry.

## Parallel-build kill switch — RETIRED

The dual-tree kill switch no longer exists. The `app/next/*` tree was
promoted to the route root in Stage C of the decommission
(`docs/decommission-plan.md`); the per-user UI-version column, its JWT sync,
and the `feature_flags` force-UI-version row were dropped by
migrations `20260620132818`
and `20260620154530` (re-cutover + legacy-table archival).
There is one app tree; there is nothing to flip. The `feature_flags`
table itself remains as infrastructure for future rollouts (no rows
are read by the proxy today).

## Finding a bug report

A student reports an error. Steps, in order:

1. **Check Sentry** for the user id or request id they pasted. If the
   stack trace is there, you have everything.
2. **Check structured logs** (emitted via `lib/api/logger.js`)
   for the request id.
3. **Try to reproduce on your own account** with the same role.
   (There is no per-user UI-version switch anymore — everyone is
   on the single app tree.)
4. **If you can't reproduce**, flip a copy of the user's role/permissions
   (never reuse their actual account) and retry.

## Rolling back a deploy

Vercel keeps the last N deployments. Promote the previous working
deployment back to production via the Vercel dashboard.

If the bug is content-related (a bad question, a broken rationale), the
fix is in the database, not the deploy. Don't roll back the build unless
the issue is code.

## Phase 2 step 9 branch deploy — DONE

Moved to `docs/history/2026-05-phase2-step9-deploy.md` (a record
from the parallel-build period; the mechanisms it describes are
retired).

## Applying a hotfix migration

**Read `supabase/migrations/README.md` first.** The migrations
directory is an audit log, not a replayable chain, and production's
migration-tracking table does not correspond to the local filenames.
**Never run `supabase db push` (or `migration up`) against
production** — it would attempt to re-apply years of already-applied
DDL.

Migrations should always land through a PR and be tested on a dev
database first. If a production-only hotfix is unavoidable:

1. Write the migration file under `supabase/migrations/YYYYMMDDHHMMSS_*.sql`
   with a clear header comment.
2. Apply it via the Supabase MCP `apply_migration` tool (which records
   its own version in the tracking table — that record is the source
   of truth; the file is the reviewable artifact).
3. Commit the migration file in a PR with a comment that the migration
   was applied out-of-band.
4. Regenerate `lib/types/database.ts` via the Supabase MCP
   `generate_typescript_types` tool.

## Seeding a dev database

1. Start local Supabase: `supabase start`
2. Reset the schema: `supabase db reset`. This replays the timestamped
   migrations from `supabase/migrations/`, but note the caveats in
   `supabase/migrations/README.md`: 42 files have no timestamp prefix
   (the CLI skips them) and there are two filename collisions, so a
   from-scratch reset is not guaranteed to reproduce the production
   schema. For a faithful dev copy, prefer a schema dump from prod.
3. If you need realistic data, dump a sanitized snapshot from prod and
   `pg_restore` it into the local instance. The sanitization script is
   (still TODO — no such script exists under `scripts/`).

## Negative-test scaffold (Playwright)

The matrix-driven authorization tests live in `tests/e2e/` and run
via Playwright. Each spec is a representative slice of the
authorization-matrix categories; full coverage stays in
`docs/authorization-matrix.md` and grows incrementally as new
routes / actions land.

### Layout

```
playwright.config.ts           Project shape + auth setup wiring
tests/e2e/
  auth.setup.ts                Logs in admin / teacher / student;
                               saves storage state to tests/.auth/
  helpers/fixtures.ts          UUIDs + matrix anchors
  api-auth.anon.spec.ts        anonymous → 401
  api-auth.student.spec.ts     student → 403 on tutor + admin
  api-auth.teacher.spec.ts     teacher → 403 on admin + cross-roster
  page-auth.teacher.spec.ts    page-level redirects + 404s
  features-parity.anon.spec.ts /features/* marketing pages render
```

### Required test users

The dev seed (`scripts/dev-seed-practice-test-v2.sql` +
`scripts/dev-seed-ui-preview.sql`) creates them. Password is
`devseed123` for all. The relationships matter — the cross-roster
tests assume student2 is NOT on the seeded teacher's roster:

| Email | Role | Roster |
|---|---|---|
| `admin@test.studyworks` | admin | sees all |
| `teacher@test.studyworks` | teacher | student1 only |
| `student1@test.studyworks` | student | on teacher's roster |
| `student2@test.studyworks` | student | NOT on teacher's roster |

### Running

First time on a machine:

```
npm install
npm run test:e2e:install   # downloads the chromium binary
```

Then any of:

```
npm run test:e2e                       # all projects
npm run test:e2e -- --project=anonymous
npm run test:e2e -- --project=teacher
npm run test:e2e:ui                    # interactive Playwright UI
```

Default target is `http://localhost:3000`; the config boots
`npm run dev` if nothing's listening. To run against a Vercel
preview instead, set `E2E_BASE_URL=<url>` and the config skips the
local server step.

### Activating the e2e auth job (CI)

The `e2e-auth` job in `.github/workflows/ci.yml` is the enforced
"no access regressions" gate (see the plan's cross-cutting standards).
It is **secret-gated**: with no `E2E_SUPABASE_URL` secret it reports
itself *skipped* (not green), so a missing test environment is visible
rather than silently passing. To make it live:

1. **Pick/prepare an E2E Supabase project.** `studyworks-dev` (us-east-2)
   is the intended target and is currently **empty**. Load the schema
   into it. The migrations directory is not replayable (see
   `supabase/migrations/README.md`), so dump production's schema and
   apply it:

   ```
   supabase db dump --project-ref <prod-ref> --schema public -f e2e-schema.sql
   psql "$E2E_DB_URL" -f e2e-schema.sql
   ```

   (Once P0.7's baseline reset lands, use that baseline instead of a
   fresh dump.)

2. **Create the four dev users + seed data.** The specs log in through
   the real `/login` form, so the auth users must exist first. Create
   `admin@ / teacher@ / student1@ / student2@test.studyworks` (password
   `devseed123`) with the fixed UUIDs in `tests/e2e/helpers/fixtures.ts`
   via the Supabase Auth admin API, then run
   `scripts/dev-seed-practice-test-v2.sql` + `scripts/dev-seed-ui-preview.sql`
   (profiles, the teacher→student1 roster edge, and practice data).

3. **Add the three repo secrets** (Settings → Secrets → Actions):
   `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`, `E2E_SERVICE_ROLE_KEY`
   pointing at that project. The job then runs `setup + anonymous +
   student + teacher + admin` on every PR.

The specs themselves (fixtures + `api-auth.*` / `page-auth.*`) were
rewritten against the generated matrix on 2026-07-13 and are ready;
only the seeded environment + secrets remain.

### Adding a test

1. Add the rule to `docs/authorization-matrix.md` first.
2. Add an entry to `tests/e2e/helpers/fixtures.ts` if it's a route
   list, otherwise hardcode in the spec.
3. Pick the right project filename suffix:
   - `*.anon.spec.ts` for anonymous
   - `*.student.spec.ts` / `*.teacher.spec.ts` / `*.admin.spec.ts`
     for role-bound tests (storage state loads automatically)
4. Each role-bound project (`student` / `teacher` / `admin`) depends
   on `setup`, which runs `auth.setup.ts` once per CI invocation.
   The `anonymous` project has no setup dependency.

### Limits of the scaffold

- **Server Actions aren't covered yet.** Driving them via Playwright
  needs the Next-internal `$ACTION_REF` ID, which changes between
  builds. Coverage approach: drive Server Actions through their UI
  surfaces (e.g. submit the QuickEditModal as the wrong role and
  assert the error toast), not direct HTTP. Tracked in matrix §4.4.
- **Manager role isn't seeded.** Manager-specific tests need a
  manager test user + a `manager_teacher_assignments` row in the
  seed — both straightforward additions when we tackle that pass.
- **Test data assertions stay shallow.** The specs assert status
  codes, not response bodies, by design — bodies vary with seed
  state, status codes don't.

## Observability — Sentry

The app forwards unhandled exceptions to Sentry from four points:

1. **Server route handlers.** Every route wrapped in `apiRoute()` /
   `legacyApiRoute()` (`lib/api/response.ts`) reports unexpected
   throws to Sentry with a `request_id` tag and `layer: route`.
   `ApiError` throws (intentional 4xx) are NOT reported.
2. **Server Components, Server Actions, the proxy (`proxy.js`,
   Next 16's middleware).** Captured automatically by Sentry's
   Next.js integration via `instrumentation.ts` → `onRequestError`.
3. **Client error boundaries.** `lib/ui/ErrorScreen.js` calls
   `Sentry.captureException(error)` and shows the resulting event id
   to the user as "Reference: …" so a support ticket can be matched
   to a Sentry issue.
4. **Root layout.** `app/global-error.js` is the last-resort
   boundary for errors thrown in the root layout itself.

### Required env vars

| Var | Where | Purpose |
|---|---|---|
| `SENTRY_DSN` | server runtime | enables server-side capture; unset → no-op |
| `NEXT_PUBLIC_SENTRY_DSN` | client + server | enables client capture |
| `SENTRY_ORG` | build step | for source-map upload |
| `SENTRY_PROJECT` | build step | for source-map upload |
| `SENTRY_AUTH_TOKEN` | build step | source-map upload auth; only set on Vercel |

When `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` are unset, the SDK
no-ops everywhere. Local dev should leave them unset by default;
set both to point at the dev Sentry project to test capture
end-to-end.

### Sample rates

- `tracesSampleRate: 0.1` (server) / `0.05` (client) in production.
- `replaysSessionSampleRate: 0` and `replaysOnErrorSampleRate: 0`
  by default. Bump per-deploy when investigating a specific UX bug.

### Triaging an alert

1. Open the Sentry issue. The `request_id` tag groups every log
   line that came from the same request — search Vercel logs for
   that id to get the full server-side context.
2. The user-facing "Reference" code shown by `ErrorScreen` is the
   Sentry event id. A support ticket that quotes that code can be
   linked back to the issue directly.
3. The `caller_role` and `event=service_role_bypass` fields on
   `lib/api/auth.ts`'s audit log (for `requireServiceRole` calls)
   live in the same Vercel log stream — use them to spot bypasses
   that shouldn't be happening.

## Content protection incident response

Scraper detection surfaces in the structured logs, not Sentry:
`lib/api/rateLimit.js` rejections show up as 429s at the call sites
that use it (the external/public API-key routes via
`lib/externalAuth.ts`, signup, and several practice actions), and
`lib/api/scraperSignals.js` emits `scraper_signal` log events.
Note that `scraperSignals` is still in shadow mode and currently has
no call sites wired up — cadence-based detection is aspirational
until a route calls `check()`. No Sentry alert is wired for either
module. If a scraper is detected (e.g. via log review or a rate-limit
spike):

1. Identify the offending user id from the log lines.
2. Look up their account in the Supabase Studio / SQL editor:
   `select id, email, role from profiles where id = '<id>';`
3. If the account is clearly a scraper (brand new, no real activity),
   deactivate: `update profiles set is_active = false where id = '<id>';`
4. If it might be a power user hitting a false positive, widen the
   rate-limit thresholds first before taking action on the account
   (defaults live in `lib/api/rateLimit.js`; per-route limits are
   passed by each call site).
5. File a Sentry-linked incident so the pattern is logged for future
   calibration.

## Demo accounts and marketing screenshots

The marketing slideshow at `/features/*` is driven by real product
pages screenshotted while signed in as one of two seeded accounts:

- `demo.student@studyworks.demo` — high-activity student profile
- `demo.tutor@studyworks.demo` — manager overseeing six demo students

Both carry `profiles.is_demo = true`. The DB-layer `demo_readonly_*`
restrictive policies (see `20260511000000_demo_readonly_foundation.sql`)
deny every INSERT / UPDATE / DELETE for sessions whose JWT carries
`app_metadata.is_demo = true`. The proxy (`proxy.js`) adds a second
gate that returns 403 on any non-GET/HEAD `/api/*` request from a
demo session, so REST writes fail fast with a clean JSON error
instead of a Postgres RLS error. Server Actions are deliberately NOT
gated at the proxy (it can't tell read actions from write actions);
demo writes through Server Actions still fail at the DB layer via
RLS.

### First-time setup per environment

1. Apply the migrations. The accounts and roster wiring land
   automatically via `20260511000001_create_demo_accounts.sql`.
2. Seed activity data once:
   ```
   SUPABASE_URL=…  SUPABASE_SERVICE_ROLE_KEY=…  npm run seed:demo
   ```
   The script is idempotent — re-running rebuilds the same data.

### Refreshing screenshots

After a UI change that affects a captured surface:

```
E2E_BASE_URL=https://<preview-url>  npm run screenshots
```

Playwright signs in via `/auth/demo/<persona>` and writes the
captured PNGs into `public/screenshots/`. Commit the regenerated
files together with the UI change.

### Adding a new captured surface

Append a tuple to `STUDENT_SHOTS` or `TUTOR_SHOTS` in
`tests/screenshots/marketing.spec.ts`, then reference the
filename from the relevant slide deck under `app/features/`.

### When a new public-schema table is added

The demo lockdown applies to existing tables at the time the
foundation migration ran. New tables MUST add three restrictive
policies before they can be considered demo-safe:

```sql
create policy demo_readonly_insert on public.<table>
  as restrictive for insert to authenticated
  with check (not public.is_demo());
create policy demo_readonly_update on public.<table>
  as restrictive for update to authenticated
  using (not public.is_demo()) with check (not public.is_demo());
create policy demo_readonly_delete on public.<table>
  as restrictive for delete to authenticated
  using (not public.is_demo());
```

The `demo-readonly.spec.ts` regression test runs in the screenshots
project; it catches the proxy gate breaking and spot-checks the DB
lockdown with a direct REST insert, but does not yet iterate every
public-schema table. A SQL-level test that does is on the follow-up
list (unverified 2026-07-12).

## Password reset flow

Recovery emails link to `/auth/confirm?token_hash=…&type=recovery&next=/auth/update-password`,
where a button POSTs the token to `/auth/confirm/verify`. That handler calls
`supabase.auth.verifyOtp({ type: 'recovery', token_hash })` server-side, mints
the session cookies, and forwards to `/auth/update-password`, which updates the
password and then revokes every other session for the account
(`signOut({ scope: 'others' })`).

Two design constraints, both learned the hard way (July 2026 incident — users
were locked out for weeks and the failure was invisible):

1. **No PKCE.** The previous flow (`resetPasswordForEmail` with a
   `redirectTo` through `/auth/callback` + `exchangeCodeForSession`) only
   worked when the emailed link was opened in the *same browser* that
   requested the reset, because the PKCE code-verifier lives in that
   browser's cookies. Phone-opens, webviews, and mail-scanner prefetches all
   dead-ended silently. `verifyOtp({ token_hash })` has no such coupling.
2. **Verify on POST, never on GET.** The token is single-use and mail
   filters (Outlook SafeLinks etc.) prefetch every link in an email. The
   `/auth/confirm` GET is inert; only the human-clicked form submission
   spends the token.

Failures now log (`password_reset_verify_failed`,
`auth_code_exchange_failed` — search Vercel logs) and land on
`/auth/update-password?error=invalid_link`, which shows the
"request a new link" state.

### Admin: send a student a login setup email

Accounts created by Lessonworks provisioning start with a random
password and no email to the student. The admin user page's **Login**
section (students and practice accounts) shows the login email, last
sign-in, when a setup link was last sent and used, and when a password
reset was last issued, and offers **Send login setup email**.

The link is **valid for 48 hours** and is our own token, not a
Supabase one. Supabase's recovery/magic-link lifetime is the
project-wide email OTP expiry, shared with "Forgot password?" and
capped at 24 hours, so a first-sign-in link that has to survive a
weekend in an inbox cannot be a raw recovery token. Instead
`lib/email/loginSetup.ts` signs an HMAC token (user id, login email,
a nonce, 48-hour expiry; key `LOGIN_SETUP_SECRET`, falling back to the
service-role key like the import review tokens) and emails
`/auth/setup?token=…` through Resend. That page is an inert
interstitial like `/auth/confirm`; its button POSTs to
`/auth/setup/verify`, which checks the token against the nonce stored
in the auth user's `app_metadata.login_setup`, then mints a recovery
token with `auth.admin.generateLink` and spends it in the same request
via `verifyOtp({ token_hash })` (the `/auth/demo` pattern), so the
student lands on `/auth/update-password` with a session exactly as a
reset does. The Supabase token lives for seconds inside that request;
the OTP expiry setting no longer affects setup links. Verifying clears
the nonce, so a link works once; resending stores a new nonce, so only
the newest link works; changing the login email retires outstanding
links too, since the email is in the signed payload. Failures redirect
to the reset page's "link expired" state and log
`login_setup_verify_failed` with a reason.

A placeholder login address (`…@provisioned.studyworks.local`, stamped
when Lessonworks had no student email) cannot receive the email;
**Change login email** rewrites the auth email (marked confirmed) and
mirrors it to `profiles.email`, which the profile form alone does not
do. Both actions are admin-only Server Actions in
`app/(admin)/admin/users/[userId]/login-actions.ts` and log
`admin_login_setup_email` / `admin_login_email_changed`.

### Dashboard configuration (manual, per environment)

The hosted dashboard has no config-as-code, so after any change to the
canonical template at `supabase/templates/recovery.html`:

1. Supabase dashboard → **Authentication → Emails → Reset Password**.
2. Subject: `Reset your Studyworks password` (kept in `supabase/config.toml`
   under `[auth.email.template.recovery]`).
3. Body: paste the contents of `supabase/templates/recovery.html`
   (the HTML comment header can be omitted).
4. **Authentication → Sessions / Rate limits**: keep the email OTP expiry at
   30–60 minutes (default 1 hour is acceptable; shorter is better) and leave
   Supabase's built-in per-email rate limit on. This governs "Forgot
   password?" links only; the admin-sent setup links carry their own
   48-hour token (see above) and are unaffected.

If the dashboard template ever reverts to `{{ .ConfirmationURL }}`, the
same-browser PKCE failure mode comes back. The signal that this happened:
`auth.flow_state` rows with `authentication_method = 'recovery'` piling up
with no matching sessions, and zero traffic on `/auth/update-password`.

Local dev needs no manual step — `supabase/config.toml` points the local
stack at the same template file, and Inbucket (port 54324) captures the
emails.

## Sign in as (staff using the app as someone else)

A tutor, manager, or admin can open the app as a person they supervise
and see exactly what that person sees. The button reads **Sign in as …**
and sits on the tutor's student page, the manager's teacher page, and
the admin user page. Code: `lib/act-as/` (start with `core.ts`).

Who may act as whom is one database function, `can_act_as(target)`:

| Staff member | May sign in as |
| --- | --- |
| Admin | Anyone but themselves |
| Manager | A tutor on their team, or one of those tutors' students (or their own students) |
| Tutor (Studyworks or outside) | A student on their roster |

During a session a gold stripe runs along the top of the window and a
pill names the person, with **Exit**. The pill can be dragged out of
the way. Exit returns to the page the session started from.

What to know before using it or answering a question about it:

- **What they do is recorded as the other person's.** Answers, study
  time, plan edits and the intake all land on the student's account.
  It is "act as", not a read-only view.
- **Closed during a session:** `/account` (login email, tutor links),
  billing (`/api/billing/*`, so no checkout or Stripe portal), and the
  sign-in pages. `/subscribe` stays viewable, because an unsubscribed
  student is sent there, but paying is refused.
- **The welcome email is not sent** by a staff session; it still goes
  out on the student's own first sign-in.
- **Two fields on the student's login record move** when a session
  starts, because starting one mints a login for them: *last sign-in*,
  and the slot that holds a pending "Forgot password?" link. A reset
  link the student requested but has not clicked yet stops working;
  they can request another. The admin **Login** section labels both
  values when they came from a staff session.
- **A session lasts two hours**, and a staff member has one at a time
  (starting another ends the first). It also ends by itself when the
  relationship goes away (student leaves the tutor's roster, role
  changes).
- **Sessions do not nest.** A manager signed in as a tutor is not
  offered that tutor's students; exit and sign in as the student
  directly.
- **Unconfirmed and deactivated accounts are refused**, with a message
  saying why.

How it stays safe: the staff member's browser never holds the other
person's login. It keeps the staff member's own session plus an opaque
httpOnly cookie (`sw-act-as`). The other person's session lives in
`act_as_sessions`, encrypted; the proxy fetches it on each request and
hands it to the server in a request header. Opening it takes the
secret in that cookie *and* a key only the server has (derived from
`SUPABASE_SERVICE_ROLE_KEY`), so the staff member cannot turn what
they hold into the other person's login, even by calling the database
directly, and so cannot change their password. A lost cookie, an
expired session, or any failed check falls back to the staff member's
own account.

Operations:

- **Who signed in as this person?** Admin user page → **Sign in as** →
  "Recent sessions as this user". Or in SQL:
  `select actor_id, actor_role, started_at, ended_at, end_reason from act_as_sessions where target_id = '<uuid>' order by started_at desc;`
- **End every open session now** (for one staff member, or drop the
  `where` to end all):
  `update act_as_sessions set ended_at = now(), end_reason = 'revoked', session_cookies = null where ended_at is null and actor_id = '<uuid>';`
  The next request from that browser falls back to their own account.
- **Logs:** `act_as_started` and `act_as_ended` (session, actor,
  target). Service-role calls made during a session carry
  `acting_actor_id` on the `service_role_bypass` line.
- **Deploying:** the migration
  (`20261207150000_act_as_sessions.sql`) and the code can go out in
  either order. Without the migration the button does not render;
  without the code the new table and functions sit unused.
- **Needs `SUPABASE_SERVICE_ROLE_KEY`** to start a session
  (`auth.admin`) and to open one on each request, so the button reports
  an error where the key is a placeholder. Rotating the key ends any
  open sessions; staff start again. `tests/e2e/act-as.teacher.spec.ts`
  covers the walk.

## SAT and ACT answer attribution

> Verified against development schema on 2026-12-14. Check migration status before deploying.

Apply `20261214212840_practice_session_attribution.sql` first and
`20261214212914_dashboard_attempt_attribution.sql` second, before releasing
the new app. Verify the columns, both unique indexes, session validation
triggers and dashboard function on the target. Regenerate database types.
The first migration preserves the existing assignment removal rules and
allows older clients to write during rollout. No history is backfilled.

- A runner save uses the owning practice session, student and question.
  The session has at most one saved response per item. In regular practice
  the first answer stands. A timed ACT section permits changes to its own answer.
- Reports about an assignment may combine multiple sessions within the same
  assignment. Automatic completion checks answers from the current session.
  Deliberate partial submission remains a separate action.
- A session link can be null on a historical answer. Keep known assignment
  links. Older ACT rows with no context or session use the previous time window.
  Never reassign ambiguous history or guess a missing answer.
- To verify, open assignments A and B with a shared item. Save different
  choices and durations. Check resume, completed status, both reports and
  the dashboard. Repeat with separate practice and a timed ACT section.
  Use synthetic accounts. Check failed saves and duplicate-key errors.
- If verification fails, stop the rollout and revert the application. Keep
  the additive columns and recorded links. Prior builds lack session
  attribution, so suspend overlapping work until the corrected version is
  ready. Reconcile any disputed scores separately from the rollback.
