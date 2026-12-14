# Development data seeding

> **Status: Living.** Project references verified against the seed script on 2026-12-14.

These utilities populate `studyworks-dev` with a small, useful data set without copying production users or student activity.

## Safety boundaries

- The source project is fixed to production ref `yggbqwlvscuzuqqpwzpj`.
- The destination project is fixed to development ref `ikzhizgsawzjpuuznfid`.
- Only the 58 question IDs in `scripts/seed-question-ids.txt` and their concept-tag links are copied.
- Staff identity fields are nulled, counters restart at zero, and rendered/derived columns are omitted.
- Profiles, auth users, assignments, and attempts are never copied from production.
- Assignment activity is generated only for four exact `@test.studyworks` synthetic users already present in development.

Never place a Supabase secret or legacy `service_role` key in a repository file, shell script, command-line argument, or PR description. Supply keys through the process environment.

## 1. Preview the question import

Set these environment variables using the secret-management method for your shell or development environment:

```text
PROD_SUPABASE_URL=https://yggbqwlvscuzuqqpwzpj.supabase.co
PROD_SUPABASE_SECRET_KEY=...
DEV_SUPABASE_URL=https://ikzhizgsawzjpuuznfid.supabase.co
DEV_SUPABASE_SECRET_KEY=...
```

Legacy `PROD_SERVICE_ROLE_KEY` and `DEV_SERVICE_ROLE_KEY` variables are also accepted during Supabase's migration to secret keys.

Run the importer without a flag. Dry-run mode is the default and performs no writes:

```sh
node scripts/seed-dev-from-prod.mjs
```

Review the reported question and tag-link totals before continuing.

## 2. Import the questions

Use the explicit write flag:

```sh
node scripts/seed-dev-from-prod.mjs --write
```

The script stops if either project URL is not the expected ref, a requested question or concept tag is missing, a database call fails, or the copied content fails its fidelity comparison.

## 3. Generate assignments and attempts

Run `scripts/seed-dev-assignments.sql` against `studyworks-dev` only after the question import succeeds. The SQL transaction checks the exact synthetic identities and minimum question counts before deleting or inserting anything.

The script creates three fixed-ID assignments, three synthetic roster members per assignment, and deterministic attempts. It is safe to rerun: only those fixed assignment IDs and their generated activity are replaced.

## Expected result

| Data | Count |
| --- | ---: |
| Imported questions | 58 |
| Concept-tag links | 24 |
| Generated assignments | 3 |
| Assignment roster rows | 9 |
| Generated attempts | 106 |

The expected assignment sizes are 12 math questions, 12 Reading and Writing questions, and 16 mixed questions.

## Testing a student account

**Living · verified in development on 2026-12-06**

Open **Admin → Users → student → Testing** and flag a dedicated student account.
Only admins can change its test settings. The Users list marks flagged accounts.
A simulation persists until changed or unflagged. It controls student navigation,
dashboard, plan visibility, performance controls and welcome routing. It never
changes access, billing, roster links, or the authenticated role. Tutor-managed
mode on an unlinked account shows an empty assignment list. It creates no tutor.

To test first login with a sponsored student, choose **Brand-new student**, check
the scope, then confirm the email. Open the dashboard as that student in a new
private window. This runs a full reset, switches to self-study and hides assigned
work. A plain full reset keeps the current view, so an assigned tutor can still
suppress automatic onboarding. Welcome email delivery is opt-in on reset.

| Reset | Effect |
| --- | --- |
| Full | Clears student activity through the original reset function, plus ACT official scores. Reopens assigned work. Preserves identity, access, classes, tutor links and tutor-authored notes. |
| Onboarding | Clears intake, SAT target and date. Remove active and draft plans first. Existing practice can still suppress automatic routing. Open /welcome directly to replay the questions. |
| Study plan | Deletes every plan and its tasks. Leaves practice and intake in place. |
| SAT practice | Removes SAT practice sessions and practice-context answers. Preserves assignment and test answers, review, ACT, and ambiguous older responses without context. |
| Assignments | Removes only this student's enrollments and mirrored tasks. Other students, the assignment definitions, answers and session history remain. |
| Generated practice | Deletes only test_seed answers and sessions. Leaves the profile test date in place. |

Practice presets are editable. Each run replaces only the previous generated batch,
using 1–500 published, standard-pool SAT multiple-choice questions. Each section
gets a separate accuracy target rounded to whole answers. Sessions cover a chosen
date window of up to 365 days in the past two years (Eastern time). The test-day
preset optionally overwrites the profile SAT date and requires no active or draft
SAT plan. Practice generation does not create official scores or test attempts.
Synthetic answers feed student reports and are excluded from question calibration.

Before deploying the UI, apply `20261206191500_admin_test_student_controls.sql`
and then `20261206194000_isolate_test_student_dashboard_answers.sql`. Generated
sessions use their own answers in the dashboard even when a question repeats.
The server action and database enforce admin authorization. The database locks
the profile and checks a flagged non-demo student, confirmation email and absence
of live subscriptions before changing data. Only view changes skip the last two
checks. Run `scripts/verify-test-student-controls.sql` on development fixtures
only. It checks successes and denials inside a rolled-back transaction. The
original `reset_test_student` RPC remains available to the onboarding E2E fixture.

### Simulate an attempt

In **Testing → Simulate an attempt**, choose an open assignment or a published
practice test. Question sets and lesson checks use the last 200 answers in
that bank, with a 70% starting estimate, or an accuracy target. An assigned
test uses its assigned sections. Standalone tests create a new practice report.
Section targets use the SAT's adaptive routing and score conversions or the
ACT form's raw score table and composite rule. The saved report shows the
attainable scores and individual responses. If a section would miss by more
than 20 SAT points or one ACT point, the simulator suggests the closest
target and saves nothing. Official scores stay unchanged.

Confirm the flagged test student's email. Started assignments and in-progress
test forms are protected. The service-only function saves all rows in one
transaction. Generated SAT answers use `test_sim` and ACT answers use
`test_sim:<session UUID>` so overlapping attempts stay separate. The
**Generated practice only** reset leaves these simulations intact. A full
reset clears them along with all other student activity.

Apply `20261207233220_simulate_student_attempt.sql` before releasing the
controls. Run `scripts/verify-simulated-attempts.sql` on development fixtures
only. Its transaction rolls back, including a deliberately invalid final
answer that checks for partial writes.
