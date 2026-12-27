# Studyworks database operations

> **Status: Living document.** Last verified against code: 2026-07-12 (official ACT scores section: 2026-12-03; sign-in-as section: 2026-12-07, studyworks-dev)
> (question-bank write policies re-verified against production
> 2026-09-01; attempt-stat read paths re-verified 2026-09-06; ACT union of
> those paths verified against production 2026-10-13;
> September 2024 H11 student readiness verified 2026-10-28; ACT
> branch of `get_question_stats` verified against production 2026-11-15;
student-entered test dates and scores applied and verified against
production 2026-11-15; row visibility rules verified against
production 2026-12-11).

Short runbook for anything that touches the Supabase database.

## Local dev

Start Supabase locally (first time takes a few minutes to pull Docker images):

```
supabase start
```

This boots Postgres, Auth, Storage, and Studio locally. The ports come from
`supabase/config.toml`:

- Postgres: `localhost:54322`
- Studio UI: `http://localhost:54323`
- Mailcatcher (Inbucket): `http://localhost:54324`

Point your `.env.local` at the local instance for dev:

```
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<printed by `supabase status`>
SUPABASE_SERVICE_ROLE_KEY=<printed by `supabase status`>
```

## Applying migrations

**Read `supabase/migrations/README.md` before touching this
workflow.** The directory is an accurate *historical record* of
schema changes, but it is NOT a replayable migration chain: 42 of the
files have no timestamp prefix (the CLI skips them), two filename
collisions exist, and production's migration-tracking table does not
correspond to the local filenames.

Every schema change is a committed file under `supabase/migrations/`.
New files are timestamped (`YYYYMMDDHHMMSS_description.sql`); the
file is the reviewable artifact, and the Supabase MCP
`apply_migration` call (which records its own version in the tracking
table) is the source of truth for what production has applied.

Reset a local database and replay the timestamped migrations (see the
README caveats — this is not guaranteed to reproduce production
schema):

```
supabase db reset
```

**Do NOT run `supabase db push` (or `migration up`) against
production.** The CLI would treat over a hundred already-applied
files as pending and attempt to re-apply years of DDL. A baseline
reset that fixes this is scheduled (see
`docs/upgrade-plan-2026-07.md` P0.7).

Create a new migration scaffold:

```
supabase migration new <description-in-kebab-case>
```

After applying any migration, regenerate `lib/types/database.ts` via
the Supabase MCP `generate_typescript_types` tool (or
`supabase gen types typescript`).

## Writing a migration

Every migration file should be:

- **Idempotent.** Use `create table if not exists`, `create or replace function`,
  `drop policy if exists` before `create policy`, etc., so replaying is safe.
- **RLS-conscious.** Any new table gets `alter table ... enable row level security`
  in the same migration, even if policies come in a follow-up.
- **Self-documenting.** A short header comment explaining what the migration
  does and why future-you will thank current-you.
- **v2 surface only.** Schema changes target the live tables
  (`questions_v2`, `assignments_v2`, the `practice_test_*_v2` cluster,
  etc.). Anything in the `_legacy` schema is historical artifact and
  should not be referenced by new code or migrations except for
  archival operations.

## Known drift

The original "schema in prod but not in migrations" drift items from
Phase 1 are resolved:

- The seven `practice_test_*` tables are committed to migrations and
  the v1 originals are archived to `_legacy`; the live cluster
  (`practice_tests_v2`, `practice_test_modules_v2`,
  `practice_test_module_items_v2`, `practice_test_attempts_v2`,
  `practice_test_module_attempts_v2`,
  `practice_test_item_attempts_v2`, `practice_test_routing_rules`) is
  what production reads.
- The `get_question_neighbors` RPC was dropped
  (`20240101000031_drop_get_question_neighbors.sql`).
- `question_availability` is still in `public` with RLS enabled and a
  permissive public-read SELECT policy (from
  `add_performance_optimizations.sql`); it has no app-code consumers
  and is pending review for retirement.

One structural drift mode remains, documented and scheduled for a
fix: the migrations directory does not correspond to production's
migration-tracking table (verified 2026-07-12 — see
`supabase/migrations/README.md`). Until the baseline reset lands,
treat the directory as an audit log, apply new migrations via the
MCP `apply_migration` tool, and never `db push` to production. Also
pending from that audit: dropping the vestigial `classes`,
`class_enrollments`, `class_invites` tables and the unused
`profile_cards` view. (The 11 `stg_*` staging tables and their
`stg_clear_practice_test` helper were dropped on dev + prod
2026-08-10 — `20260810131605_drop_stg_staging_tables.sql` — after
the owner confirmed they were no longer in use; they had RLS
disabled and were flagged by the security advisor.)

## Assignment deletion

On the assignment detail page, tutors can delete an unstarted assignment for one student.
The assigning tutor, their supervising managers, and admins can use this action.
The database checks for saved work, removes the recipient and their pending study-plan
task, and retires the assignment if no students remain.

## Scheduled jobs

**Mastery snapshots (`skill_mastery_snapshots`, upgrade plan §1.1).**
The per-skill mastery time series is populated by
`public.snapshot_all_skill_mastery(current_date)` — one row per
(student, test_type, domain, skill) as of the given date. History was
seeded once via `public.backfill_skill_mastery_snapshots('sat')`
(activity-day resolution). The mastery formula lives in
`public.compute_mastery_score` (SQL) and `lib/mastery.ts`
(`masteryFromAggregates`), pinned to the shared vector
`lib/mastery.fixtures.json` — change all three together.

The nightly trigger is **not yet scheduled**: `pg_cron` is available
but not installed in the production project (verified 2026-07-13). To
enable, install the extension and schedule:

```sql
select cron.schedule('nightly-mastery', '15 7 * * *',
  $$ select public.snapshot_all_skill_mastery(current_date) $$);
```

(Alternatively, a Vercel cron can hit an authenticated endpoint that
calls the function via the service role.) Until then, run
`snapshot_all_skill_mastery(current_date)` on demand to refresh.

**Item statistics (`item_stats`, §1.7).** Empirical per-question stats
(p-value, distractor distribution, discrimination) are recomputed by
`public.refresh_item_stats()` — the denormalized
`questions_v2.attempt_count` is stale and must NOT be used for p-values.
Not scheduled; run on demand (or wire alongside the nightly mastery
job). The mis-key report is the view `public.item_miskey_audit`
(staff-only) — review before changing any answer key.

**Live per-question stats (`get_question_stats`, 2026-08-19).** The
staff "Stats" modal on the question review page
(`lib/practice/QuestionStatsButton.tsx`, fetched lazily on open via
`lib/practice/question-stats-actions.ts`) calls
`public.get_question_stats(question_id)` — SECURITY DEFINER, gated on
`is_teacher()`, aggregates only. It recomputes on demand for one
question over practice **and** test attempts (unlike `item_stats`,
which is a practice-only snapshot) and returns two cuts: `all`
(bank-wide — the reason it needs SECURITY DEFINER; the `attempts`
SELECT policy is roster-scoped so a manager querying directly would
silently get "my roster" numbers) and `roster` (restricted to
`list_visible_users()`, i.e. what the caller can already see under
RLS). ~60 ms on the most-attempted question in production. The app
gate (`QUESTION_STATS_ROLES` in `lib/practice/question-stats.ts`) is
teacher + manager + admin as of 2026-08-20, matching the SQL gate —
teachers see bank-wide aggregates their roster-scoped row access
doesn't grant, the same deliberate exposure as `item_stats`. Internal
helper `public.question_stats_cut(uuid, uuid[])` has execute revoked
from every app role.
Since 2026-09-06 every attempts scan inside both functions requires a
`profiles` row for the attempt's user, so an auth user with no profile
(a test account) no longer feeds the bank-wide cut, the discrimination
coefficient, or the skill baselines. Staff attempts (tutor training,
tutors' own practice) still count in the `all` cut.
Since 2026-11-15 (`20261115180000_act_question_stats.sql`) the same
entry point serves ACT ids: when the id is not a `questions_v2` row it
hands off to `public.act_question_stats(uuid)`, which builds the same
payload from `act_attempts` (chosen label via `act_answer_options`),
ACT taxonomy (math subcategory, else category), the question's own
form placement, and `practice_sessions.marked_positions` on ACT test
section sessions. Payloads carry `test_type` (`sat` | `act`); ACT adds
`option_labels`. ACT test omissions write no attempt row, so ACT
`no_response` is always 0. Before this, every ACT Stats click returned
"Question not found". Both ACT helpers (`act_question_stats`,
`act_question_stats_cut`) have execute revoked from every app role.

**Student stat tiles count every attempt source (2026-09-06).** The
tutor student detail page, the student dashboard and the shared
`/stats` view read `student_practice_stats`,
`get_student_dashboard_stats` and `get_student_extended_stats`. All
three used to filter on `attempts.source = 'practice'`, which dropped
every practice-test attempt (in-app and Bluebook-uploaded) — 46% of
student rows in production — while the weekly trend chart on the same
page (`get_roster_weekly_trend`) counted everything. They now count
every row, matching `get_question_stats`: a blank test response
(placeholder row, `is_correct = false`) counts as an incorrect attempt,
test-scoring style. The admin landing tile "Practice attempts" keeps
its practice-only filter deliberately.

**Student stat tiles count ACT attempts too (2026-10-13).**
`student_practice_stats`, `get_practice_streak`,
`get_roster_weekly_trend` and the `by_day` series of
`get_student_extended_stats` union `act_attempts` with `attempts`
(migration `20261013100000`), so an ACT-only student no longer reads
as inactive on the dashboard, the tutor roster trend or `/stats`.
The per-domain and per-skill breakdowns stay SAT-only; the ACT
breakdown (section → category, difficulty 1–5) comes from
`get_act_student_stats(p_user_id, p_week_ago, p_lookback_start)`
(SECURITY INVOKER, granted to `authenticated`). The same migration
lets `review_queue.item_type` carry `act_question`, so missed ACT
questions enter the spaced-repetition queue like SAT ones.

**Per-skill difficulty breakdown (`get_student_skill_breakdown`,
2026-12-06).** The Performance page (`/performance`, and the tutor's
`/tutor/students/[id]/stats`) reads one student's SAT answers grouped
by domain, skill, difficulty and source (practice test or not: `source = 'practice_test'`
or `context_type = 'test'`, so the test student simulator's `test_sim`
answers count as tests — migration `20261209150000`), with an
optional `p_range_start` — null means all time, the page's default
(migration `20261206170000`). It counts every attempt row, like the
stat tiles above, over published, unbroken, undeleted `questions_v2`
rows of any pool: it reports what the student answered, it does not
select questions. SECURITY INVOKER, so the `attempts` row-level rules
decide whose rows come back; no snapshot table sits behind it — the
heaviest production record (2,836 answers) returns in about 30 ms.

**Practice-test first touch is on-conflict safe (2026-09-06).** The
answer save, the mark-for-review toggle and the time-ping beacon all
create the per-question `attempts` row + `practice_test_item_attempts_v2`
link through `claimItemAttempt` (`lib/practice-test/claim-item-attempt.ts`).
The link insert is `ON CONFLICT DO NOTHING` on the table's unique
(module attempt, item) pair; a loser deletes the `attempts` row it just
created and applies its write to the winner's row. Before this, two
first touches in the same instant each left an `attempts` row and the
second one stayed unlinked — 185 such orphan twins accrued between May
and August 2026 and still exist (they inflate per-question attempt
counts by one each; cleanup is a separate decision).

**Lesson blocks keep their ids across saves (2026-09-06).** Student
progress (`lesson_progress.completed_blocks`, the keys of
`check_answers`) is keyed on `lesson_blocks.id`. Both block writers —
Admin → Import (replace and append) and the lesson editor's Save — now
go through `reconcileBlockRows` / `persistReconciledBlocks`
(`lib/lesson/block-identity.ts`): a stored row's uuid is reused when the
incoming block carries it or shares its stable key (`content.id`, else a
fingerprint of the block's own text — a check's prompt, a Desmos title,
a text block's html; the single `lesson_complete` block always matches),
unmatched incoming blocks are inserted, unclaimed stored rows deleted.
The importer now also persists an author-given spec `id` as `content.id`
on raw check blocks. Before this every save cleared the lesson and
minted fresh uuids; the 2026-09-03 re-import of all 36 lessons left 33
of 34 progress rows in production pointing at ids that no longer exist,
and the old block rows are gone (no snapshot), so that history cannot be
remapped. Readers cope: `resolveLessonProgress`
(`lib/lesson/progress-report.mjs`) intersects a progress row with the
lesson's current block ids, and the per-student report, the assignment
roster and the student viewer count only what resolves, telling the
reader when stale entries were dropped.

**Hardest/easiest ranking (`question_accuracy_ranking`, 2026-08-19).**
`/admin/performance` ranks questions via
`public.question_accuracy_ranking(min_students)` — first-attempt
accuracy per published, non-broken question, SECURITY INVOKER (RLS on
`attempts` scopes it; the admin page sees the whole bank). ~170 ms
warm in production. It replaced the last reader of
`questions_v2.attempt_count` / `correct_count`; those columns are now
commented `LEGACY — unmaintained` and are slated to be dropped in the
Phase 3 `questions_v2` normalization. Do not read them.

**Entitlements switchover (`entitlements`, §1.5).** The licensing
resolver `has_plan()`/`effective_plan()` is **live**: the
`entitlements_gate` flag was flipped `on` in production 2026-07-17
(after re-verifying parity — 0 lose / 0 gain across 78 users — and a
33/33 e2e auth run against dev soaking `on`). The enforcement path
(`proxy.js`, `lib/subscription.js`) consults the resolver, which also
activates the owner-chosen live-derived sponsored policy: removing or
un-sponsoring the link revokes access immediately. Since migration
`20261114011641` (dev and production 2026-11-14; production dry-run
parity 0 changes across 98 users) only a link with
`teacher_student_assignments.sponsored` to a still-exempt tutor
sponsors; a plain roster link grants nothing (see docs/billing.md, "Who
gets free access"). Students read their own tutors through `my_tutors()`
(`20261114012820`) because profiles RLS has no student → tutor path. Resolver errors fall back to the
legacy verdict. Rollback is `update feature_flags set value='off'
where key='entitlements_gate'` (propagates within the 30s cache).

## Rules that trusted every teacher

Until 2026-11-14 several policies used `is_teacher()` as if it meant
"Studyworks staff". Once codeless tutor signup opened to outside, paying
tutors, that let any tutor, through the database API, add or delete any
student's official scores and test registrations, put any student on
their own assignment, read and approve Bluebook submissions, and read
every tutor's question notes. Migration `20261114115428` scoped them:

| Table | Rule now |
| --- | --- |
| `sat_official_scores`, `sat_test_registrations` (INSERT/DELETE) | `is_teacher() and can_view(student_id)` (students: own rows, see "Official test dates and scores") |
| `act_official_scores` (INSERT/DELETE, created 2026-12-02 with these rules) | same, and a tutor's INSERT also pins `created_by = auth.uid()` |
| `assignment_students_v2` (INSERT) | assignment's teacher **and** `can_view(student_id)`, or admin |
| `bluebook_submissions` (staff SELECT/review), `bluebook_calibration_responses` (SELECT) | `is_studyworks_staff()` |
| `question_notes` (SELECT) | own notes, or `is_studyworks_staff()` |

Migration `20261114160750` added the rest:

| Table / function | Rule now |
| --- | --- |
| `teacher_student_assignments` (DELETE) | admin; a tutor's **own unsponsored** link (`tsa_delete_own_tutor`); a student's own link (`tsa_delete_own_student`) |
| `can_contribute()` (Bluebook submission inserts) | `is_studyworks_staff()` or the `contributor` role |
| `lesson_revisions` (INSERT/UPDATE) | `is_studyworks_staff()` (lesson-edit drafting) |

`is_studyworks_staff()` is admin, manager, or a teacher with
`subscription_exempt` — what `is_teacher()` used to mean. In the app,
`isOutsideTeacher()` / `assertStudyworksTool()` (`lib/api/auth.ts`) are
the mirror: outside tutors don't see Contribute or lesson drafting. The Bluebook
review server actions apply the same rule. On-screen question notes are
unchanged (the loader reads with the service client and filters by
author hierarchy). Still `is_teacher()` and deliberately left: concept
tags, saved Desmos states, and draft/generated question pools (content,
not student data). New policies should not use bare `is_teacher()` for
anything student- or Studyworks-internal.

## Official test dates and scores

`sat_test_registrations` (one row per SAT sitting a student is
registered for) and `sat_official_scores` (one row per SAT/PSAT score
report) are written by tutors from the student page and, since
migration `20261115210000`, by students themselves from Performance →
Test dates & scores (`app/(student)/performance`).

| Who | INSERT | DELETE |
| --- | --- | --- |
| Tutor | `is_teacher() and can_view(student_id)` | same |
| Student | `student_id = auth.uid() and created_by = auth.uid()` | same: only rows they entered |

Students and tutors can include any of the eight optional domain bands
when entering a SAT or PSAT score. Tutors who can manage a student's scores
can update only the domain bands on a saved score. A row with
`created_by = student_id` is **self-reported**. The rules live in
`lib/practice/official-tests.ts`:

- Self-reported scores are shown everywhere (tutors see a
  "Self-reported" badge) but are **left out** of the starting/final
  score, impact and target-reach numbers (`buildArchiveSummary`, used
  by the roster's archived view, `/tutor/performance` and the student
  page) and of the LessonWorks sync. Any new reader that judges a
  tutor or sends scores out must select `student_id, created_by` and
  apply `countedOfficialScores()`.
- To count a self-reported score, a tutor removes it and adds it again
  from the score report.
- One row per sitting: `unique (student_id, test_date)` on
  registrations and `unique (student_id, test_date, test_type)` on
  scores. Scores are checked in the database too (sections 160–800 in
  steps of 10, total = R&W + Math, type SAT or PSAT); the app applies
  the per-test ranges (SAT 200–800, PSAT 160–760).

**Official ACT scores** live in their own table, `act_official_scores`
(migration `20261202144303`), not in `sat_official_scores`: readers of
that table (`buildArchiveSummary`, the progress chart, the LessonWorks
sync) assume every row is on the 1600 scale. One row per sitting
(`unique (student_id, test_date)`); English, Math and Reading 1–36 are
required, Science is optional, and the composite is stored as printed
on the report. A CHECK accepts either rule: the rounded average of
English, Math and Reading (enhanced ACT, Sept 2025 onward) or of all
four sections (classic). Access is the same as the SAT scores table
above, except that a tutor's INSERT also requires
`created_by = auth.uid()`, so neither side can forge who entered a row;
`anon` has no grant, and the demo read-only policies apply. Tutors add
and remove them from the student page's Tests & scores tab
(`act-score-actions.ts`); rules are in `lib/practice/act-official-scores.ts`.
Students add and remove their own (self-reported) ACT scores in the ACT
view of /performance, on the tab labeled "Official scores"
(`app/(student)/performance/actions.ts`); tutor-entered rows show there
but can't be removed by the student. No impact number or external sync
reads ACT scores. The one other reader is the SAT vs ACT card
(`lib/practice/load-sat-act-scores.ts`, on the caller's RLS client),
which puts them beside SAT scores on one scale with the 2018 ACT/SAT
concordance. The concordance is a static module
(`lib/practice/sat-act-concordance.ts`), not a table: it is fixed public
reference data.

**Which test date counts.** `profiles.sat_test_date` is the date the
student is *studying for*. The welcome wizard builds the first plan
from it. The Performance tab sets it, and so does the plan hub's
Adjust; choosing a date there also moves an active SAT plan and
re-paces its remaining weeks. `/account` shows it but no longer edits
it. The countdowns (dashboard greeting, Performance's Test date tile) and
the plan forms' default date use `resolveTestDate()`: the active
plan's date, then the chosen date if still ahead, then the soonest
upcoming registration.

## Who may write the question bank

`questions_v2` write policies, as of 2026-09-01:

| Policy | Command | Predicate |
| --- | --- | --- |
| `questions_v2_admin_all` | ALL | `is_admin()` — `app_metadata.role = 'admin'` |
| `questions_v2_manager_update` | UPDATE | `is_manager()` — role in (`manager`, `admin`) |
| `questions_v2_select_all` | SELECT | any authenticated user |
| `demo_readonly_*` | INSERT/UPDATE/DELETE | restrictive; `not is_demo()` |

So managers may **correct** existing questions but not create or
delete them; creating and deleting stays admin-only.

`questions_v2_manager_update`
(`20260901120000_questions_v2_manager_update_policy.sql`) closes a
gap that made the Broken panel's "Save corrections" a silent no-op
for managers: the app gated the action on
`requireRole(['manager', 'admin'])` while the DB granted writes only
to `is_admin()`, so a manager's UPDATE matched no policy and hit
zero rows. **Postgres does not raise on that, and PostgREST returns
204 with `error: null`** — the Server Action saw success and told
the manager the correction was saved.

The general lesson, for any app-layer role gate that fronts a write:
`.update()` alone cannot tell "wrote the row" from "RLS filtered it
away". Chain `.select('id')` and fail when the result is empty —
`lib/practice/broken-actions.js` does this on both of its writes.

## Safe service-role usage

Every service-role client (`createServiceClient()` from
`lib/supabase/server.ts`, or the `requireServiceRole('reason')` helper
in `lib/api/auth.ts`) bypasses RLS. Before using one, ask:

1. **Can this query run as the authenticated user against RLS?** If yes,
   do that instead. The RLS-scoped client is the default.
2. **If not, why?** The only valid reasons are: cross-user aggregation
   for admin analytics, webhook handlers that run as the system, and
   internal cleanup jobs. Document the reason inline.
3. **Does the route still gate on a role check?** If the service role
   is bypassing RLS *and* the route has no application-layer role
   check, any authed user can see any row. That's a data leak.

Authenticated routes go through `requireServiceRole('reason')`, which
logs a structured `service_role_bypass` event (with `reason`,
`user_id`, `caller_role`) on every call. A handful of system-context
call sites have no authenticated caller and use `createServiceClient()`
directly instead: the Stripe webhook, the signup route, the demo
auto-login route (`app/auth/demo/[persona]`), the lessonworks sync
cron, and the external/public API-key routes. Those API-key routes
(`app/api/external/*`, `app/api/public/*`) gate access via
`requireExternalApiAccess` in `lib/externalAuth.ts` — a rate limit
plus a constant-time (`timingSafeEqual`) API-key check — since the
proxy skips session auth for them. Either way, every call site is
audit-greppable.

## Sign in as sessions

`act_as_sessions` (migration `20261207150000_act_as_sessions.sql`)
records every session in which a staff member used the app as someone
else; the feature is described in `docs/runbook.md` ("Sign in as") and
`lib/act-as/core.ts`. One row per session, kept after it ends.

| Column | Meaning |
| --- | --- |
| `actor_id`, `actor_role` | The staff member, and their role when it started |
| `target_id`, `target_role` | Who they signed in as |
| `secret_hash` | sha256 of the secret half of the browser's `sw-act-as` cookie |
| `session_cookies` | The target's Supabase session cookies while live, encrypted by the app; null once ended |
| `return_path` | Page to go back to on Exit |
| `started_at`, `expires_at`, `ended_at`, `end_reason` | Two-hour lifetime; `exit`, `expired`, `revoked`, `replaced`, `session_lost`, `mismatch` |

The privilege boundary is in SQL. Nothing is granted on the table but
an admin-only `SELECT` of the audit columns (a column-level grant:
`select *` is refused, name the columns). `secret_hash` and
`session_cookies` are readable only by the `SECURITY DEFINER`
functions, which are also the only writers. `session_cookies` is
ciphertext even to them: the app seals it (`sealSession` in
`lib/act-as/core.ts`, AES-256-GCM) under a key derived from
`SUPABASE_SERVICE_ROLE_KEY` and the cookie's secret, of which the
table holds only the hash. A staff member calling `act_as_resolve`
directly therefore gets nothing they can use.

| Function | Caller | Does |
| --- | --- | --- |
| `can_act_as(target)` | anyone signed in | The rule: admin → anyone; manager → a tutor or student they can view; teacher → a student they can view. Roles from `profiles`, relationships from `can_view_from`. Never true for a demo session or for yourself. |
| `act_as_begin(target, secret_hash, cookies, return_path)` | the staff member | Re-checks the rule, ends their other open session, inserts the row. Raises `42501` otherwise. |
| `act_as_resolve(id, secret)` | the staff member, every request | Returns the (encrypted) cookies to the row's own actor with the right secret, while live and still allowed; ends the row when it has expired (`expired`) or the rule no longer holds (`revoked`). |
| `act_as_store(id, secret, cookies)` | the staff member | Saves the target's cookies after a token refresh. |
| `act_as_end(id, secret, reason)` | either party | Ends the row, clears the cookies, returns `return_path`. |

A new role, or a new way for one user to supervise another, needs a
decision in `can_act_as` (and its mirror for buttons, `roleMayActAs`
in `lib/act-as/core.ts`). Until then the new role can act as no one.

Starting a session is the one step that needs the service role
(`auth.admin.generateLink` to mint the target's login), through
`requireServiceRole` in `lib/act-as/actions.ts`.

## Question pools and import batches

The SAT question bank has three visibility pools:

- `questions_v2.pool = 'standard'` — the default bank. All
  pre-existing rows.
- `pool = 'opt_in'` — externally sourced import batches (e.g. the
  March 2026 SAT reconstruction set). Served to a student **only**
  when they have a per-set access grant and select the batch in the practice launcher's "Extra
  practice sets" section, or through explicit by-id selection
  (quick-find click-through, lesson packs, admin surfaces).
- `pool = 'lesson_drill'` — original drills linked by `drill_lesson_id`.
  Lesson practice in the Study Plan and on the lesson completion screen
  draws from this pool. Scheduled lesson retrieval gives priority to the
  later-review phase. Practice sessions prefer fresh questions and show
  the selected questions in difficulty order. Drill visibility follows
  the linked published lesson, with administrator access for review.

`questions_v2.batch_id` → `question_batches`, which carries the
batch's provenance (`source`, `label`, `administration_date`) for
trend analysis across administrations. `published_question_batches`
is the launcher's rollup view; `published_question_taxonomy` counts
the standard pool only.

**Invariant for new code: every filter-driven `questions_v2`
selector (anything that picks questions by taxonomy/difficulty
rather than by explicit id list) must gate on `pool = 'standard'`
unless it deliberately implements batch opt-in or selects by exact
lesson ID for a drill.** Current gated
sites: the practice launcher, quick-find search, the welcome
diagnostic, Today drills, the review-queue skill leg, the
mid-session difficulty detour, tutor assignment generation, and
tutor training practice. Attempt-driven surfaces (weak-questions
drill, review-queue question leg) are deliberately unfiltered — they
only resurface questions the student already answered.

The approved lesson catalog is under `content/drill-questions/lesson-bank-2026-11-20/`.
Run `node scripts/build-lesson-drill-import.ts` to generate the seed SQL
after applying `20261120204732_lesson_drill_pool.sql`. The seed matches
the existing published lesson IDs and skips questions already imported.

Supplemental importer access migrations (development and production verified 2026-09-15) add `question_batch_access` and restrictive read policies. Admins grant/revoke individual student access; staff retain review access. Student access requires published, active questions, even for direct ID queries. Anonymous supplemental reads are denied. See `sat-import-comparison.md` for migration order and verification.

Import mechanics: importers stamp `source` + `source_external_id`
per question (now enforced unique where non-null, so a re-run
conflicts instead of silently duplicating — upsert on that pair),
point `batch_id` at the batch row, and copy the batch's `pool`. Promoting a batch into the standard bank means
updating `question_batches.pool` **and** its questions' `pool`.

## Lesson packs

A lesson pack is a tutor's hand-picked, ordered question list for one
test (`lesson_packs.test_type`, `sat` or `act`). SAT packs keep their
rows in `lesson_pack_questions` (FK to `questions_v2`), ACT packs in
`lesson_pack_act_questions` (FK to `act_questions`). Triggers keep each
row in the table that matches its pack, and a pack can change test only
while it is empty. Owner-or-admin RLS on `lesson_packs` governs all of
it; nothing here uses the service role.

- `lesson_pack_items` (view): both junctions as one relation with an
  `is_available` flag (SAT: published, not broken, not deleted; ACT:
  not broken, not deleted). Assigning a pack snapshots the available
  rows into `assignments_v2.question_ids` and takes `test_type` from
  the pack.
- `lesson_pack_overview` (view): one row per pack with question counts
  and how often it has been assigned. The list page and the
  new-assignment picker read it.
- `lesson_pack_add_questions(pack, ids[])` and
  `lesson_pack_set_order(pack, ids[])`: one-call writes used by the
  builder. Adds skip duplicates, unavailable questions, lesson drills
  and anything past the 200-question cap, and return the ids added.

The builder's library search defaults to `pool = 'standard'`; choosing
"Extra practice sets" is the deliberate by-id opt-in described above.
`lesson_drill` questions are never offered.

## Who can read whose rows

The visibility rule is: yourself; a tutor's students
(`teacher_student_assignments`); a manager's tutors
(`manager_teacher_assignments`) and those tutors' students; the legacy
class path; and admins see everyone. It is stated in three functions
that must agree:

| Function | Shape | Used by |
| --- | --- | --- |
| `can_view(target)` / `can_view_from(viewer, target)` | one yes/no per call | write policies (INSERT/UPDATE/DELETE), RPCs, `can_act_as` |
| `visible_user_ids()` | the whole set, once | the SELECT policies below |
| `list_visible_users(role_filter)` | the set joined to `profiles`, admins included | `attempts_select`, list-my-people pages |

Since migration `20261211201500` the SELECT policies on `profiles`,
`study_plans`, `plan_tasks`, `assignments_v2`, `assignment_students_v2`
and `practice_sessions` are set-based: they test
`<column> in (select visible_user_ids())` (plus
`visible_recipient_assignment_ids()` and
`visible_teacher_assignment_ids()` for the two assignment tables), with
`(select is_admin())` and `(select auth.uid())` as one-time lookups.
Postgres runs each of those sub-selects once per query. The earlier
policies called `can_view()` per row; because it is `SECURITY DEFINER`
it cannot be inlined, and it cost about 1.45 ms per
`assignment_students_v2` row and 0.6 ms per `profiles` row in
production, on every row a query touched before its own filters.

Rules for changing any of this:

- **Do not put `can_view(col)` (or any `SECURITY DEFINER` helper taking
  a row's column) in a SELECT policy on a table that is read in lists.**
  Use `col in (select visible_user_ids())`. Write policies may keep
  `can_view()`; they check a few rows per statement.
- **Change the rule in all three functions together.**
  `tests/sql/visibility-rls.sql` (CI) fails if `visible_user_ids()`
  disagrees with `can_view_from()` or `list_visible_users()`.
- That test is also the isolation suite: it loads the pre-`20261211201500`
  rules from `tests/sql/fixtures/visibility-rls-baseline.sql`, records
  every row each of 16 users (students, tutors, managers, admin, a
  user with no profile, a user with no relationships) can read, applies
  the migration, and requires the record to be identical and to match
  hand-written expectations. Extend the cast and the `expected` table
  when a new relationship type is added.

## Back-test helpers (historical)

`scripts/can_view_backtest.mjs` compares the `can_view(target)`
function against the pre-refactor helper stack
(`teacher_can_view_student`, manager assignments, admin check, self
check). It was the precondition gate for the Phase 2 RLS rewrite,
which has since shipped — `can_view` landed in
`20240101000004_create_can_view_function.sql` and the visibility
policies switched onto it in
`20240101000012_replace_visibility_policies_with_can_view.sql`. The
script is read-only and kept for regression use; expected output is
"zero diffs".

## ACT question display codes

Every `act_questions` row has a unique, permanent `display_code`. The four
sequences begin at `ACT-E-00001` (English), `ACT-M-00001` (Math),
`ACT-R-00001` (Reading) and `ACT-S-00001` (Science). The numeric part
expands beyond five digits. Use the UUID for joins, `external_id` for legacy
source references and `source_ordinal` for the original form position.
Reports and bank search use the display code, independent of assignment order.

Apply `20261220181720_act_question_display_codes.sql` before deploying readers.
It backfills each section by creation time, source test, source ordinal and UUID,
including retired items. On new single or bulk inserts, omit `display_code`.
A database trigger assigns it regardless of caller input. Edits must preserve
the section and code. Reuse existing UUIDs when linking an imported item.
A new row receives a new number. Gaps from failed inserts and deletions are
expected. Never reset the sequences or renumber surviving rows.

After import, compare the row count with the number of distinct codes per
section. Verify a code by opening the same item in the bank and a report.
For application rollback, leave the column, trigger, index and sequences in
place so future inserts remain compatible and published codes stay stable.
The regression in `tests/sql/act-question-display-codes.sql` runs against a
disposable PostgreSQL database.

## ACT math answer choices

Verified 2026-10-26. The ACT importer reads all printed answer choices and
marks the original correct answer from the source key. For five-choice Math,
it removes one random wrong choice, preserves the remaining order, and relabels
the choices A–D. The correct flag stays attached to its answer content, so its
new label becomes the bank's answer key. Four-choice Math and other sections
keep their choices. Missing or ambiguous keys remain intact for correction.

New parsed drafts contain the reduced choices before review. Single and bulk
approval also normalize older staged five-choice Math drafts before inserting
the bank question. The reduced options are saved with a condition that the
original draft choices and review status still match, so retries reuse the
same removal and concurrent changes require a reload. Source PDFs and offline
source packages retain their printed choices and official answer keys.

## September 2024 ACT H11 readiness

Verified in production on 2026-10-28. `ACT-2024-Sep` now has all 215
student-visible questions: English 75, Math 60, Reading 40, Science 40.
Math questions 31, 33, and 34 already existed but were flagged `is_broken`,
which reduced the visible Math count to 57 and triggered the test hub's
format-review gate. The import job and all 155 non-Math drafts were already
completed/approved; there was no missing Math draft batch to re-import.

The local `content/import/Sept2024/ACT-202409-Form-H11.pdf` was preserved
byte-for-byte. Source review restored those three questions, replaced Q31's
side-by-side table layout with one four-column table, restored Q4 distractors
`0.003` and `0.014`, and restored the squared factors in Q49 choices A and B.
The restored questions and Q49 include explanations. All 215 question IDs, 860 option
IDs, answer flags, difficulty/taxonomy/Modeling metadata, and existing student
history were preserved. The 155 non-Math keys, 60 Math Modeling flags, and
219 score-conversion rows were checked against the booklet. All 60 Math
answers were reviewed by their answer content because legacy five-choice
source letters differ from the bank's four-choice letters.

The live readback matched the prepared repairs exactly. The actual shared
question renderer passed 430 browser checks (every question at 390px and
1280px), with four options, working figures, no MathJax errors, and no page
width overflow. Eight additional checks covered the new explanations in review mode.
The app's format assessment returns `classic` with no review
reason; the Math section plan contains 60 questions and 60 minutes.

The source identity, original/repaired content, official Math keys, and
verification receipt are in
`content/question-repairs/2026-10/act-h11-math-finalization.json`.
Run `node --experimental-strip-types scripts/question-repairs/verify-act-h11.ts`
for read-only record validation. An optional `--snapshot <file>` checks a fresh
snapshot with `questions`, `scales`, and `job` fields. Local before/after
snapshots, source-key extraction, SQL, and browser evidence are retained under
`tmp/sep2024-finalization-20261028/`.
