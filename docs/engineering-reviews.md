# Engineering assessments

> **Status: Living.** First review on 2026-12-14 against [main at 8346683](https://github.com/studyworksprep/sat-practice-app/commit/834668310e7c2b7dd581d6874c450c86139f556d).
> Update the evidence and date when a finding is resolved. Keep student data out of this register.

The first pass covers access, preservation of student work and recovery.
It uses source, synthetic cases and [CI run 49314975345](https://github.com/studyworksprep/sat-practice-app/actions/runs/49314975345).
The baseline passed 1,188 unit tests and 115 browser tests, with eight browser
tests skipped. Counts describe that run only. No production records, backup
settings or live policies were inspected.

| Priority | Finding | Evidence needed to close |
| --- | --- | --- |
| 1a | Overlapping SAT and ACT sessions can share one saved answer | Independent answers, time and automatic completion for each assignment |
| 1b | One answer can appear in two ordinary ACT reports | Explicit attribution across save, reporting and assignment management, with overlap tests |
| 2 | A roster change needs verification across layers | Passing database transition test and active staff session and manager browser tests |
| 3 | Current ability to restore data and files is unmeasured | Dated isolated restore, measured loss window and elapsed time against agreed targets |
| 4 | Several history checks run separately from standard CI | Reproducible isolated setup and a recorded pass for the affected changes |

### Implementation update, 2026-12-14

The session attribution change addresses findings 1a and 1b for new work.
[Save and completion tests](../lib/practice/session-attribution.test.mjs) reproduce
both opening orders, the missing item in a partial assignment, a retry, separate
practice and a timed ACT edit. [SQL checks](../tests/sql/practice-session-attribution.sql)
cover removal order, identity validation and duplicates. Follow the
[release checks](runbook.md#sat-and-act-answer-attribution) before closing the
findings. Historical ACT answers without a reliable origin remain ambiguous.

## 1. Authorization and student isolation

**Evidence.** [The SQL fixture](../tests/sql/visibility-rls.sql) compares six
tables across 16 signed-in identities and anonymous access. It includes two
managers, shared students and students without tutors. [Teacher page tests](../tests/e2e/page-auth.teacher.spec.ts)
cover roster boundaries. [Delegated session tests](../tests/e2e/act-as.teacher.spec.ts)
cover entry, restricted account access, exit and denial for an unrelated student.
[Proxy tests](../lib/act-as/proxy-act-as.test.mjs) cover refusing a write after a
session ends. The [authorization matrix](authorization-matrix.md) inventories
guards by file. It cannot prove which individual records an operation allows.

**Added in this review.** The SQL test now checks the exact viewers of a shared
student's profile, plan, both tasks and practice session. Removing one tutor
must preserve the other tutor's access and the manager's remaining path.
Removing that second tutor from the manager's team must then remove the manager's
access while retaining the student's, direct tutor's and admin's access.
This checks reads in a disposable fixture. Assignment ownership is a separate
rule and the fixture uses simplified assignment write policies.

**Added 2026-12-14.** The [delegation SQL fixture](../tests/sql/delegated-session.sql)
runs in the disposable roster suite. A shared student's manager keeps access
through a remaining tutor. Losing the last path ends the session and clears its
stored state. Reassignment permits a fresh session without reviving the old one.

The [staff browser test](../tests/e2e/delegated-session.teacher.spec.ts) runs in
the teacher project. It creates separate manager, tutor, colleague and student
logins against the seeded development database and removes them in cleanup.
It checks a manager's own and unrelated SAT reports, including an actual PDF
download for the authorized student. For both team removal and roster removal,
a previously successful error-log save must receive HTTP 409 on the next
request. The test compares saved notes across all fixture accounts, checks the
revocation record and reopens the reports as the colleague and student.

Verify both the roster suite output and the named browser test in CI.
Locally use `psql -v ON_ERROR_STOP=1 -f tests/sql/delegated-session.sql` on an
empty disposable PostgreSQL database and `npx playwright test --project=teacher
delegated-session` with the CI development variables and a localhost app.
A skipped test is inconclusive. These checks cover new requests after removal.
They do not retract data already displayed or downloaded, cancel transactions
authorized before removal, or cover every export and write path.

## 2. Historical integrity and scoring

### Reproduced with synthetic data — overlapping SAT and ACT saves

**Highest priority.** In both subjects, the second submission received feedback
but no separate answer was saved. Both one-question assignments were marked
complete. This is independent of the ACT report issue below. A report that
correctly filters by assignment still cannot display a missing answer.

The experiment ran [submitAnswer and the auto-completion helper](../lib/practice/session-actions.ts)
against a synthetic in-memory database. It modeled the filters, first matching
row, inserts, time increments and completion updates. Authentication, grading,
rate limiting, review scheduling and session-closing dependencies were isolated.
Deferred callbacks ran after each response. This checks the application decisions,
not live database triggers, user frequency or the full browser path.

1. Give the same student two ordinary one-question assignments with one shared
   question. Open session A at 10:00 and B at 10:01.
2. At 10:03 submit the correct choice in A with 17 seconds of time. At 10:05
   submit a different, wrong choice in B with 11 seconds.
3. Repeat for both subjects with B opened at 10:04 as the control.

| Subject | B opened | Saved rows and time | Assignments marked complete |
| --- | --- | --- | --- |
| SAT | Before A answered | One correct, 28 s, attributed to A | Both |
| ACT | Before A answered | One correct, 28 s, ordinary practice | Both |
| SAT and ACT, separately | After A answered | One correct, 17 s and one incorrect, 11 s | Both |

The existing-answer lookup and automatic completion use student, question and
a lower bound on time. The SAT insert includes assignment context, but those
checks do not use it. A previous answer can therefore satisfy another open
session's lookup. The first change should distinguish each session's attempt
and preserve assignment attribution. Repeating a submission in the **same**
session must still respect first-answer rules. Verify separately that a changed
answer in a timed section is confined to that section.

**Acceptance test.** Run both opening orders on both subjects, including a
retry and a separate practice session. Check actual saved responses, time,
completion and reports. Also test a two-question assignment where only one
answer belongs to it. The missing question must prevent automatic completion.
Preserve deliberate partial submission as a separate operation. Do not infer
missing responses from elapsed time or change historical scores automatically.

### Reproduced with synthetic data — overlapping ACT reports

One ordinary answer appeared in two separate reports. The second report
credited the same answer and elapsed time despite receiving no answer of its own.
The experiment ran the actual [ACT review loader](../lib/practice/build-act-session-review.js)
with an in-memory query fixture supporting the user, question, date and ordering
filters. Annotation services were stubbed. It did not submit work to a live site.

| One student, one shared math question | Observed attempted | Observed status | Time credited |
| --- | ---: | --- | ---: |
| Ordinary session A opened at 10:00 | 1 | Correct | 17 s |
| Ordinary session B opened at 10:01 | 1 | Correct | 17 s |
| Control opened at 10:04 | 0 | Unanswered | — |
| Simulated session opened at 10:00 | 0 | Unanswered | — |

To repeat, use the query fixture in [assignment-report.test.ts](../lib/practice/assignment-report.test.ts)
and loader setup in [build-act-session-review.test.mjs](../lib/practice/build-act-session-review.test.mjs).
Give the two ordinary sessions distinct IDs and assignment IDs. Save just one
correct row at 10:03 UTC with source `practice` and `time_spent_ms = 17000`.
Load each report separately. The database row in this case has no information
that distinguishes A from B.

**Scope.** [The session filter](../lib/practice-test/act-report.ts) separates
generated simulations by session ID. Ordinary answers qualify by student,
question and time. The [tutor summary](../app/%28tutor%29/tutor/assignments/%5Bid%5D/page.js)
also uses broad ACT matching. The [recorded assignment removal migration](../supabase/migrations/20261207185237_delete_unstarted_assignment_recipient.sql)
conservatively treats matching work as started. An untouched assignment could
therefore be retained. The experiment established report behavior only. It
does not establish production frequency, changed official scores or lost records.

**Recommended fix.** Verify the current schema and all answer sources. Record
the originating session and assignment for future saves, including resume and
retry. Use one matching rule across summaries, individual reports and deletion
eligibility. Leave ambiguous historical answers intact and flag uncertainty
before any reattribution. Test two overlapping assignments plus unrelated
practice, a retry, a simulation and both orders of first save versus removal.
Only the intended assignment should receive credit. No saved work may disappear.

### Controls that already exist

- [SAT report tests](../lib/practice/assignment-report.test.ts) cover overlapping
  assignments. [Plan tests](../lib/plan/regenerate-week.test.mjs) retain completed
  tasks, [ACT conversion tests](../lib/practice-test/act-attempt.test.mjs) retain
  a raw score across retry and [import tests](../lib/sat-import/review.test.mjs)
  preserve option identities and grading properties.
- The [default workflow](../.github/workflows/ci.yml) runs SQL fixtures on empty
  PostgreSQL. The [assignment removal](../supabase/tests/delete_unstarted_assignment_recipient.sql),
  [plan editor](../supabase/tests/modular_study_plan_editor.sql) and
  [target change](../supabase/tests/profile_study_plan_target.sql) tests need a
  prepared development schema and are outside that run. The [import replacement
  browser test](../tests/e2e/question-import-replacement.admin.spec.ts) also needs
  explicit opt-in. Run them on an isolated seeded target for relevant changes.
  Save the results and account for any skips. Never substitute production.

## 3. Backups and recovery

**Evidence.** The [October 30 migration](supabase-east-migration.md) recorded
verification of 139 data tables, 505 policies and 50 files, including login,
save and reload checks. Its earlier backup observation predates cutover.
The CI migration tests exercise helpers and safeguards. Neither establishes
current retention or the time needed to recover a recent student save.
The old regional copy predates subsequent writes. Historical [migration files](../supabase/migrations/README.md)
are not a replayable restore plan. The development seed guide now references
the same source as the guarded seed script.

**Rehearsal.** The operations owner should record acceptable downtime and data
loss before starting. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
exclude stored file contents. Verify independent copies of both.

1. Record the latest successful database restore point, object snapshot time,
   retention, point-in-time recovery setting and timestamp of the last known
   consistent student save. Verify that the backup can be retrieved.
2. Use an empty, isolated target with outbound email, billing, scheduled jobs
   and external integrations disabled. Rehearse with synthetic fixtures first.
   Keep production data out of development. A real backup drill needs a
   separately controlled target with equivalent privacy protections.
3. Restore records and file contents. Check ownership, row counts, sequences,
   access rules, file hashes and lesson images. Sign in with a test account,
   verify a known score report, save one answer and reload it.
4. Record elapsed time, latest consistent save, observed loss window, mismatches,
   pass or fail against targets and follow-up owner. Verify cleanup.
   Do not rerun retired migration commands or switch live traffic in this drill.

## Remaining review sequence

| Area | First evidence to collect |
| --- | --- |
| Regression coverage | Compare critical workflows with actual CI steps and skipped tests, starting with the seeded cases above |
| Query scalability | Measure assignment list, dashboard and report reads at current and 10× synthetic history, including query count, payload and p95 |
| Shared business logic | Compare status, attribution and scoring decisions across student, tutor, summary and export paths |
| Monitoring | Trace a failed save and a delayed report using synthetic events, check alerts and removal of private data |
| UI consistency | Inventory duplicate controls and states across practice, assignments, lessons and reports |
| Technical debt | Rank duplicated implementations and high-change modules by regression history and cost |
| Accessibility | Exercise a full keyboard, zoom and narrow-screen practice session with equations, diagrams and save feedback |
