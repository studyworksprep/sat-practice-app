# Studyworks Upgrade Plan — July 2026

> **Status: Living document — the active roadmap.** Baseline verified
> against code + production: 2026-07-12; §6.1 student shell note verified 2026-11-03 (SAT vs ACT card: 2026-12-03; Performance page: 2026-12-06; tutor student page: 2026-12-08). Delivery is tracked in the
> **Status ledger** below (last updated 2026-08-18) — every phase PR
> updates it, per the docs rules.

## Status ledger (updated 2026-08-18)

| Item | Status | Landed | Notes |
|---|---|---|---|
| P0.1 region colocation | **Done** | 2026-07-12 | `pdx1` |
| P0.2 submit-path latency | **Done** | 2026-07-12 | |
| P0.3 report de-waterfall | **Done** | 2026-07-12 | |
| P0.4 assignment-creation load | **Done** | 2026-07-12 | |
| P0.5 CI enforcement | **Done** | 2026-07-15 | typecheck/unit/hygiene 07-12; e2e-auth gate **live and enforcing** after PRs #191–#193 (31/31 on every PR) |
| P0.6 public surface hardening | **Done** | 2026-07-12 | |
| P0.7 hygiene | Partial | 2026-07-12 | comment scrub, service-role audit, README, matrix, tutorial done; **migration baseline reset + vestigial drops still pending** (scheduled op) |
| 1.1–1.9 knowledge model | **Done** | 2026-07-13 | PR #189; live in production (snapshots, curriculum, coverage, entitlements infra, attempt context, item stats, bank gate, snapshot-on-edit) |
| 1.2 active curriculum settings | **Done** | 2026-08-18 | `/admin/content/units` now has separate Coverage priorities and Syllabus settings views. Admins can edit the active `curriculum_units` settings already consumed by the product: expected minutes and mastery threshold, plus move units earlier/later within their Math or R&W teaching order. Taxonomy identity stays read-only; mastery-bar changes carry an impact confirmation; existing plan tasks are never rewritten. Prerequisites remain deliberately omitted until plan generation consumes them. Writes use the normal admin/RLS client through colocated Server Actions; no service-role bypass or schema change. |
| 1.5 tutor-onboarding policy | **Done** | 2026-07-16 | Owner policy encoded: admin-issued `teacher_codes` = Studyworks tutor (free, `subscription_exempt`); codeless teacher signup reopened for outside tutors (paid); sponsorship qualified — only a Studyworks tutor's roster edge grants a student free access. Resolver corrected (`20260716150000`) and **applied to production 2026-07-16** (owner-authorized; live-catalog verified; retention 0 lose / 0 gain across 77 users); proxy's blanket teacher bypass reverted |
| 1.5 `entitlements_gate` wiring | **Done** | 2026-07-16 | proxy.js + `userHasAccess` consult the flag (30s cache; resolver errors fall back to legacy; provenance fields preserved for the billing UI). Verified both ways in dev: e2e 33/33 under **off** and **on**; sponsored access live-derived under on (rostered student passes, unrostered bounces); rollback restores legacy exactly |
| 1.5 student invitations | **Done** | 2026-07-16 | Incident response (a shared multi-use tutor code granted a stranger free access; account revoked same day): sponsored student intake moved to **admin-issued, single-use invitation codes** (`student_invite_codes`, migration `20260716210000` — **applied to production 2026-07-16**, owner-authorized, ahead of the PR #201 deploy). Invite from /admin/users (email + tutor → code + welcome email); the invited email is the contact point, not a lock (students may sign up under another address) — the tracker on /admin/users/codes records claimed when/by whom/tutor. The multi-use `teacher_invite_code` is roster-only and **rejected for Studyworks tutors** at signup AND in-app; outside tutors keep it (their students pay). Full matrix verified live in dev; e2e 33/33 |
| 1.5 explicit sponsorship | **Done** | 2026-11-14 | A roster link no longer implies free access: `teacher_student_assignments.sponsored` (admin-only, DB-guarded) decides it, so every tutor can invite private, paying students from `/tutor/roster` (`create_student_invitation()`, never sponsored, 25/day). Migrations `20261114011641` + `20261114012820` applied to dev and production 2026-11-14 (PR #487). Production dry run first: 0 of 98 users' access changed; all 85 existing links were to Studyworks tutors and were backfilled as sponsored |
| Tutor readiness (round 2) | **Done** | 2026-11-14 | Tutors remove unsponsored students from the roster and students leave tutors (`tsa_delete_own_*` policies); Contribute and lesson-edit drafting are Studyworks-only (`can_contribute()`, `lesson_revisions` RLS, nav, pages, actions via `assertStudyworksTool`); `/features/teachers` no longer claims bulk add, class groups or CSV export; end-to-end tutor-invitation spec with the `student6` fixture; stale `features-parity` markers fixed. Migration `20261114160750` applied to dev and production 2026-11-14 (PR #489) |
| Tutor readiness (round 1) | **Done** | 2026-11-14 | For independent tutors and their paying students: every student content route requires a plan (`/learn`, `/assignments`, `/flashcards`, `/plan`, `/performance`, `/notes` added to the proxy gate); the plan bought follows the role (`lib/billing/plan-for-role.ts`); Roster badges students who need a subscription (`roster_plan_status()`); policies that trusted any teacher scoped (`is_studyworks_staff()`, own students). Migrations `20261114115405` + `20261114115428` applied to dev and production 2026-11-14 (PR #488). Round 2 follows in the next row |
| Assignment review flag | **Done** | 2026-11-15 | Finished homework no longer drops off the tutor's student page: `assignment_students_v2.reviewed_at` / `reviewed_by` record that a tutor went over an assignment with the student, set through `set_assignment_reviewed()` (any teacher, manager or admin who can view the student; a trigger keeps students and everyone else off the columns). The Overview's "Open work" card became **Not yet reviewed** (every finished-but-unreviewed assignment, then up to five open ones), and the Assignments tab leads with Ready to review, then Open, then Reviewed (`lib/tutor/assignment-review.ts`); each row has a Reviewed checkbox, and so does the header of the homework report (`/tutor/sessions/[id]` for an assignment session, and `/tutor/assignments/[id]/students/[studentId]` including lesson reports) and of the practice test results page (`/tutor/students/[id]/tests/[attemptId]/results`, SAT and ACT) when the attempt completed a practice-test assignment (`pickPracticeTestAssignment` inverts `resolveDashboardReport`), for students, not trainees (`lib/tutor/ReviewedCheckbox.tsx`). Finished rows on the student page link through `/tutor/dashboard/review/[assignmentId]/[studentId]` to their report. Backfill: work finished more than 14 days before the migration starts reviewed (`reviewed_by` null), leaving 24 production rows to review, at most 4 per student. Migration `20261115152919` applied to dev and production 2026-11-15 |
| Student page tabs as routes | **Done** | 2026-12-08 | The tutor's student page (`/tutor/students/[id]`) was one route whose five tabs were `?tab=` views, so every tab ran the whole 21-read loader and a click showed nothing until all of it returned. Each tab is now its own route under a shared layout (`app/(tutor)/tutor/students/[studentId]/(profile)/`): Overview · Assignments · Tests & scores · Practice · **Coverage** (new) · Statistics · Study plan, with Settings reached from a header button. The layout holds the breadcrumb, the student's name and the tab bar and does not re-render between tabs; each tab loads only what it shows (`_load/`), and `(profile)/loading.tsx` puts a skeleton under the tab bar the moment a tab is clicked. The five snapshot tiles moved onto the Overview, so the other tabs start about 150px higher. Statistics and Study plan are the same pages as before at the same URLs (`…/stats`, `…/plan`), now drawn inside the shell (`StudentStatsView` gained `embedded`). Old `?tab=` links redirect. **Coverage** is the session workspace's Coverage & trend table (`get_student_coverage`) grouped by domain, with a questions-tried column, started / mastered / decayed counts and the review-queue due count; a student with ACT practice also gets ACT accuracy by section and category (the curriculum has no ACT units). **The session workspace (4.1) is retired**: nobody used it (session reports are written on the management platform when hours are logged; production `tutor_notes` was empty), `/tutor/session/[id]` redirects to the student page, and the roster's Session button and the header's Start session are gone. Its prep card, predicted band and note form are not shown anywhere for now (`lib/tutor/prep.ts` and the `tutor_notes` table are untouched); the prep pieces are slated for the Overview. No schema change |
| 1.5 `entitlements_gate` flip | **Done** | 2026-07-17 | **ON in production** (owner-authorized). Preconditions re-run same day: parity 0 lose / 0 gain across 78 users on live prod data; e2e auth suite 33/33 against dev soaking `on`. Live-verified post-flip via both demo personas (tutor + student load their dashboards; no `/subscribe` bounce). Rollback remains `value='off'`, propagates within the 30s cache |
| 2.1 plan schema | **Done** | 2026-07-14 | |
| 2.2 generator | **Done** | 2026-07-14 | deterministic v1 |
| 2.3 student "Today" | **Done** (folded into the dashboard 2026-09-19) | 2026-07-16 | **2026-09-19: Today is a box, not a page** — the daily surface is the dashboard's Tasks box (`app/(student)/dashboard/TasksCard.tsx`, Server Actions in `dashboard/task-actions.ts`), `/today` redirects to `/dashboard`, and the sidebar anchor is Dashboard · Plan · Performance; see `student-onboarding-and-plan-redesign-2026-09.md` §6.3. Original entry: PR #196; drill starts stamp `plan_task_id`, auto-completion verified end-to-end. **2026-08-01: plan surfaces label tasks with full skill names, never taxonomy codes** — `lib/plan/task-labels.ts` (one home, unit-tested): generator payloads now store full names, and render time upgrades already-stored legacy code titles ("Drill: CAS/TSP" → "Drill: Text Structure and Purpose") by exact-pattern match against the payload's own codes, so hand-typed tutor titles are never touched; consumed by Today, the tutor plan page, and the generator rationale. Verified live in dev on the seeded plan (student Today + tutor plan editor) |
| 2.4 tutor surfaces | **Done** | 2026-07-17 | **November 16 modular expansion:** blank drafts, whole-unit controls, durable exclusions, and balanced lesson/practice/mixed review; see `study-plan-editor.md`. generate/review/activate (07-14) + **plan editor & adherence**: move-to-week, swap unit, remove, add manual task (all stamping `plan_tasks.source`), regenerate-a-week (`regenerateWeekTasks` — preserves tutor tasks + completed history); adherence (`lib/plan/adherence.ts`, one home) as on-track/behind/ahead on the plan page and a sortable Plan column on the roster. Editor uses selects rather than drag — same verbs, no client drag dependency |
| 2.5 re-pacing | **Done** | 2026-07-17 | engine + `proposeRepace` (07-14); **weekly job live**: Vercel cron Mondays 11:00 UTC → `/api/cron/repace` (CRON_SECRET contract, same as the lessonworks cron; admin can trigger manually with `?threshold=N`). Orchestration extracted to `lib/plan/repace-runner.ts` (one home; `proposeRepace` and the cron share it). Routing per spec: tutored student → draft + roster "Review draft" chip; self-serve → auto-apply + Today-page "plan was updated" note (system drafts carry `created_by = null`). Verified in dev: no-drift no-op, forced re-pace preserved tutor tasks and parked a draft for review, 401 on bad/missing secret |
| Phase 2 acceptance | **Met** | 2026-07-17 | Demonstrated end-to-end in dev via the §6.4 wizard: goal → short diagnostic (6 questions in dev's small bank; ~16 in prod) → mastery snapshot → generated 12-week plan → activate → Today's first task, with the first task matching the diagnostic's weakest skill. No human involvement |
| Phase 3 pedagogy loop | **Done** (authoring ongoing) | 2026-07-18 | 3.1–3.5 all shipped; what remains is the 3.4 *content* workstream (authoring a lesson per unit + hints for high-traffic questions — human+AI production, tooling in place). Acceptance shape holds: plan generation emits lesson → scaffolded drill → spaced reviews linked by skill code |
| 3.2 scaffolding | **Done** | 2026-07-18 | **Progressive hints shipped end-to-end**: `questions_v2.hints` + `question_content_drafts.hints` (migration `20260718120000`, **applied to dev + prod**); authoring via the drafts editor (one hint per line, promote copies non-NULL); the practice runner offers "Need a nudge?" → progressive amber callouts (MathJax-rendered on the fly, sanitized + watermarked like rationale) — the test runner's separate loader never selects the column (Bluebook parity). Usage recorded on `attempts.response_json` (`{hints_used: n}`, first-attempt-wins). **Hint-weighted mastery live**: `get_skill_mastery_asof` (migration `20260718121000`, dev + prod, baselined from the live catalog) half-weights hint-assisted corrects; `lib/mastery.ts` mirrors it (`HINT_CORRECT_FACTOR`, unit-tested); `compute_mastery_score` untouched. A/B-verified in dev: same attempt scores mastery 3 hinted vs 6 unhinted. **Difficulty ramping (static) shipped**: weak-queue drills present easy→hard (selection stays priority-first), plan-task drills order candidates by difficulty; the free-practice launcher already had `easy_first`. **Dynamic detours shipped 2026-07-18**: two consecutive misses in a student practice/review session → the runner probes `getDetourOptions` and offers a "step back" card with only the options that exist — inject an easier same-skill question (`injectEasierQuestion` **appends** to `question_ids`; append-only keeps `marked_positions` and the review report's positional mapping intact; capped 2/session on `filter_criteria.detour_count`) and/or the skill's §3.3 tagged lesson. The client jumps to the appended question and Next hops back to where the student left off (`detourReturnRef`); the walk grows via stateful `total`. Test runner untouched (separate component — Bluebook parity by construction); training mode excluded. Live-verified in dev end-to-end. **Update 2026-08-06 — detours are now switchable per student**: `profiles.practice_detours_enabled` (tri-state, resolved by `lib/practice/detour-preference.mjs`; migration `20260806130000`, **applied to dev + prod**) defaults **off** for a student with an assigned tutor — a crafted tutor assignment should run as it was built — and **on** for a self-guided student, with no backfill so later signups and later tutor links land right. Switchable from the tutor's student-detail page (via the roster `updateStudentProfile` allowlist) and from the student's Account page; the runner drops it into `detourEligible` so the miss streak is never counted, and `loadDetourSession` re-checks it server-side so a direct action call can't bypass it. Hint *content* for the top ~500 questions is 3.4 workstream authoring |
| 3.3 weak skills → lessons | **Done** | 2026-07-18 | One shared resolver, `recommendLessonsForSkills()` (`lib/lesson/recommend.ts`): skill codes → published lessons via skill-level `lesson_topics` tags — the same published-only rule as `get_plan_inputs.has_lesson`; grouping/ordering pure and unit-tested. Surfaced in all three §3.3 spots: **Review hub** Common Errors rows carry "Learn it first →" beside the drill button (`skill_code` threaded through `commonErrorsFromAttempts`; ACT rows have no SAT skill codes and simply render no link); **post-drill report** gets a "Learn it first" card (top 3 most-missed skills with a tagged lesson, built in `build-session-review`, student review page only); **plan generation** already emitted lesson-before-drill for weak units (2.2) — the Today launcher's inline `lesson_topics` join now goes through the shared resolver instead. All surfaces degrade to no-recommendation while `lesson_topics` coverage is sparse (3.4 authoring populates it). Verified live in dev (LEQ-tagged lesson: hub link + click-through, report card) |
| 3.5 content efficacy | **Done** | 2026-07-18 | `feature_efficacy(lesson_id, skill_code, pre/post attempts+accuracy, students)` (migration `20260718230000` + safeupdate fix, **applied to dev + prod**): per (lesson, tagged skill), first-attempt practice accuracy before vs after each student's `lesson_progress.completed_at`, paired students only (≥1 attempt both sides) — first-attempt convention matches `get_skill_mastery_asof`, so "post" measures fresh questions. Refresh = SECURITY DEFINER `refresh_feature_efficacy()`, service_role-only (item_stats pattern; found live: the API path loads safeupdate → the DELETE needs `where true`), triggered from the **/admin/lessons** "Refresh efficacy" button via `requireServiceRole(allowedRoles:['admin'])`; wire onto the nightly snapshot job when pg_cron lands. Surface: an Efficacy column on /admin/lessons (attempts-weighted pre→post across the lesson's skills, per-skill tooltip, paired-student count). Live-verified in dev (hand-computed split matches; refresh picks up new attempts). Prod baseline: 0 rows (no completed tagged lessons yet — fills as 3.4 authoring ships). The manager instruction-gap consumer stays Phase 5 |
| 3.4 content production tooling | **Done** | 2026-07-17 | The §1.4 coverage audit is now a living worklist: `/admin/content/units` ranks all 29 SAT curriculum units weakest-coverage-first (published-question depth; lesson coverage via skill-level `lesson_topics` tags AND the legacy lesson-pack proxy), linking into the lesson tools. `get_plan_inputs.has_lesson` now honors **published lessons tagged via `lesson_topics`** OR the pack proxy (migration `20260717190000`, **applied to dev + prod**; live-verified in dev — tagging a published lesson to a skill flips its unit to covered; signature unchanged, no type regen needed). Prod baseline 2026-07-17: **0/29 units have a published lesson** (16 pack-proxied), 3,381 published questions. The authoring workstream itself (a lesson per unit through the AI generate flow + builder review, populating `lesson_topics`) is human+AI work, now unblocked and measurable — note the plan's "~40 units" target overshoots the 29-unit curriculum grain. **Update 2026-07-27 — AI generator converged onto the import format**: the generate flow now emits the LessonTemplateSpec of `docs/lesson-json-authoring-guide.md` and compiles through the shared importer (`lib/lesson/generated-spec.mjs` resolves generator-only kinds — question_suggestion/figure/graph_image/video_placeholder — then `compileLessonTemplateSpec` + `validateLessonBlocks`; `lessonGenMapper.ts` retired; unit-tested, model-output normalization keeps drafts saveable). The prompt now encodes the guide's §2 instructional standard, and the generator gained the guide's full vocabulary: retry checks (`allow_retry`+hint), **branch/rejoin remediation** (`branching_question` + manual branch fields — closing the deferred "generator-emitted check-remediation branches" item), calculator presentation objects, and gated Desmos transfer tasks (AI-authored `require_success` arrives disabled with a warning; admin re-enables after verifying). First live generation against the real model still to be exercised. **2026-07-27 pipeline smoke test (dev, stubbed model output through the real server pipeline + student runtime)**: generate → preview → save → student playthrough all verified — branch/rejoin routing, retry hint gating, question_suggestion → bank question resolution, browser-side graph_image render/upload, require_success disarm warning. Two compiler fixes landed: branching_question `question_html`/`explanation_html` now flatten to plain text + LaTeX for the check prompt (MathText renders literal tags otherwise), and the editor-template placeholder explanation no longer leaks into compiled lessons when `explanation_html` is omitted. Unit-prefilled generation briefs and `lesson_topics` stamping on save landed 2026-07-27 with the foundations/patterns schema (PR #232; that workstream's ledger lives in `docs/foundations-and-question-patterns.md` §3.4). **2026-07-27 Callout sync**: the authoring guide's Callout convention (plain `<blockquote>` boxes, PR #230) is now encoded in both generator prompts in `lessonGenPrompt.ts`; the stale prod `ai_prompt_templates` row (saved 2026-07-18, predating the §2-standard prompt rewrite) was **deleted** — the code-side default is the live template again and stays authoritative until someone saves a new shared override from the generate page. Hints authoring stays blocked on 3.2's `hints` schema |
| 3.1 spaced repetition | **Done** | 2026-07-17 | `review_queue` table (migration `20260717150000`, **applied to dev + prod**) + SM-2-lite scheduler (`lib/review/schedule.ts`, pure, unit-tested; intervals capped at a 30-day test-prep horizon). Intake: wrong answers enqueue / correct answers advance via `submitAnswer` (deferred `after()`, best-effort, keyed to the first-attempt-wins insert); decayed coverage units enqueue skill micro-drills (reconciled against `get_student_coverage` on Review-hub and plan-task loads — recovery removes them); flashcard ratings feed due-date scheduling and the review picker goes due-first (weighted-random is now the fallback). Consumption: Review hub "Due for review" card, and plan `review` tasks spawn an SRS session (due questions + micro-drills for ≤2 due skills) stamping `plan_task_id` — **review tasks finally auto-complete** via the existing session trigger; weak-queue is the dry-queue fallback and manual Mark-done stays as the escape hatch. `vocab` item_type reserved but unwired (`sat_vocabulary_progress` has no runtime path today — nothing to migrate until vocab practice exists). Verified live in dev: wrong→1d `again`, correct reviews 1→3→7d `good`, plan task completed `via` the session trigger, rating 5→5d `easy`; e2e 33/33 |
| Phase 4 tutor cockpit | **Done** | 2026-07-31 | All four items shipped 2026-07-31 (4.1 workspace → 4.2 presenter → 4.3 one-click authoring → 4.4 rollups) |
| 4.4 six-questions rollups | **Done** | 2026-07-31 | The student header now answers the six questions on one page: the snapshot's Activity column gains a **Plan** row (adherence chip + summary line via the shared `loadStudentPlanState`; "Draft awaiting review" / "No plan" fallbacks) and a **Coverage** row (started/total units + mastered/decayed counts from `get_student_coverage` — decayed tints the row red). The roster **Performance page gains per-skill 4-week mastery deltas**: new RPC `get_roster_skill_trend(p_roster, p_days, p_test_type)` (migration `20260731210000`, applied to dev; **applied to production 2026-08-01**, owner-authorized) — a set-wise SECURITY INVOKER wrapper over `get_skill_mastery_asof` evaluated at today and today−28d per roster member, averaged per skill, so the signal is live from attempts rather than waiting on the snapshot job. Heatmap tiles carry a ▲/▼ delta chip and the sort dropdown gains **"Improving least (4-wk Δ)"** — the misleading lowest-current-accuracy inference is replaced by a real, sortable answer (null-delta skills sink to the end). Live-verified in dev: tile shows ▲ +6.5 matching hand-checked per-student asof values; student header shows Behind + 5/29 units on seeded student1 |
| 4.3 one-click authoring | **Done** | 2026-07-31 | All four verbs. **Assign from weaknesses**: `?from_student=` on /tutor/assignments/new resolves server-side via `get_roster_skill_performance` (30-day window, same floors as the prep card) into the weighted skill picker — most-missed skill lands at 2×, next at 1.5× — with the student pre-checked; entry links on the student page's Assignments card, the session workspace's quick actions, and the workspace focus card. **Templates**: new `assignment_templates` table (migration `20260731170000`, applied to dev; **applied to production 2026-08-01**, owner-authorized; owner-only RLS) — a "save these filters as a template" checkbox on create snapshots the questions `filter_criteria` (already a lossless capture of the form), and a "Start from a template" shelf on the form applies/deletes them; applying re-samples fresh questions from the recipe. Prefill lands via server-resolved props + a remount key on the client island (lazy `useState` initializers don't re-run on same-route client navigation — found live, fixed with `key={template ?? from_student}`). **Reassign a copy** (`reassign-actions.ts` + `ReassignPanel` on the assignment detail page): mints a NEW assignment with the same content (question_ids snapshot verbatim) + fresh due date for the picked students — deliberately distinct from AddMembers, which shares the row. **Lesson type surfaced**: fourth radio on the form with a published-lessons picker; `buildLessonPayload` now requires `status='published'` and lesson assignments get the same default-title convention as packs; the student detail page's dead `/lessons/` href fixed to `/learn/`. Live-verified in dev end-to-end (weakness prefill → create → template saved → shelf apply → reassign copy landed on new id with the right student; lesson radio lists the published lesson) |
| 4.2 presenter mode | **Done** | 2026-07-31 | `PresenterMode` (`lib/practice/PresenterMode.tsx`, client, portaled to `<body>`) mounted from BOTH `AssignmentReport` and `GroupAssignmentReport` via a header "▶ Present" button: full-viewport takeover + best-effort browser fullscreen (Esc and the fullscreenchange listener stay in sync), projected type with A−/A+ zoom steps, ←/→ keyboard walk, R reveals the current question, Reveal-all, and a collapsible jump map (reuses `QuestionMapGrid`). The reports keep owning selection/reveal state and pass the rendered question in as children — reveals made while presenting stay marked on the map after exit. **Excalidraw annotation layer wired** (the §4.2 "already-installed" note pays off): lazy-loaded on first Draw toggle with the same dynamic-import pattern as the notes modal, transparent canvas over the question, scene preserved across toggles in a ref, deliberately not persisted (whiteboard, not document). Group presenter shows the `CohortBreakdown` strip above the question. Live-verified in dev on both report types (nav/reveal/reveal-all/map/draw/exit, state persistence). No schema, no route, no access-path change — presenter is client-side state inside the existing report pages, so shell suppression wasn't even needed. **2026-08-01 refinements**: Next/Back no longer bounces fullscreen (the fullscreen effect was re-running because `onExit` is an inline closure; now mount-only via a ref); losing fullscreen no longer closes presenter (native dialogs — e.g. Excalidraw's image-upload picker — force fullscreen off; a "⛶ Fullscreen" button re-enters instead, Esc-outside-fullscreen still exits); the draw layer covers only the content stage and pads the question down so Excalidraw's toolbar never covers text; **Desmos pane added** for math questions (runner's two-column format via the shared `DesmosPanel`, left side, default on, per-question storage keys, "Calculator" toolbar toggle, gated by the reports' existing math-domain set) with a **draggable divider** (pointer-captured drag + arrow keys on the focused separator, clamped 25–65%, width persisted in localStorage, default 46%); the question map now defaults open at the top and **stays open on cell click** (close-on-select was a holdover from the closed-by-default drawer). **Excalidraw clear-canvas replaced**: its confirm dialog portals outside the fullscreened element (invisible in fullscreen) and confirming reset the canvas background to white over the question — the action + background picker are disabled via UIOptions and a top-bar "Clear drawing" button empties elements through the imperative API (background untouched); an onChange guard snaps `viewBackgroundColor` back to transparent if anything ever resets it. **Question meta strip added**: domain · skill + a gold Band chip under the top bar, fed per-question from the reports' taxonomy. **Concept tags in presenter**: collapsed behind a "Show tags" toggle where tags usually sit (below the question) — staff-facing, so hidden from the projector by default; the toggle only renders for manager/admin (the reports' server-resolved `canTag` gate) and expands to the same ConceptTags editor, so tagging works as usual mid-session. **Presenter extended to practice-test results (2026-08-03)**: `TestResultsInteractive` gains a staff-only ▶ Present button (teacher/manager/admin — students never see it) sharing the page's existing selection + reveal state, so the reveal-gated flow carries over exactly (student's original answer always shown; correct answer + rationale wait for Reveal); module-grouped jump map, meta strip, Desmos two-column on math items, and the tags toggle all come along as PresenterMode props. En route: dev's seeded stub test attempt (no module attempts) caused an infinite lobby↔results redirect loop when touched — parked as `abandoned`; a real completed attempt of Seed Practice Test 1 now exists for student1. **Dense map mode (2026-08-03)**: `QuestionMapGrid` gains a `dense` prop (~22px cells, module groups flowing horizontally as a slim heat strip, scaled-down status badges); presenter auto-enables it above 40 questions so a 98-question test map takes ~2 slim rows instead of four stacked blocks — assignment-sized maps and the in-page review panes keep the standard treatment. **Map columns + frameless questions (2026-08-03)**: dense map groups carrying a `column` key stack per subject (RW M1 over M2 beside Math M1 over M2) instead of free-flow wrapping that orphaned the last module; and presenter renders questions via QuestionRenderer's new `frameless` prop — card chrome dropped so reading's passage|question split fills the stage like math's calculator|question split (single-column stacks clamp to 920px). Verified in dev by temporarily seeding a stimulus onto a seed RW question (dev has none) — reverted after |
| 4.1 session workspace | **Done** | 2026-07-31 | `/tutor/session/[studentId]`: one screen composing student snapshot (predicted band), plan adherence (extracted shared loader `lib/plan/load-plan-state.ts` — the plan page consumes it too), per-unit coverage + 4-week trend (**first UI consumer of `get_student_coverage`**), review-queue summary, recent assignments with report deep-links, quick actions (assign / plan / profile). **Prep card** (`lib/tutor/prep.ts`, pure + unit-tested): mastery movers = diff of `get_skill_mastery_asof` at the window edges (first app callers of that RPC — skills only move if they saw new attempts), struggled-with via single-student `get_roster_skill_performance`, suggested focus by priority (catch up behind plan → recover decayed → strengthen weakest drillable → start next unit). "Since last session" anchors to the newest `tutor_notes.session_at` — new table (migration `20260731120000`, applied to dev; **applied to production 2026-08-01**, owner-authorized): tutor-authored student-scoped notes, the note quick-action doubles as the session log; **staff-only RLS** (`is_teacher() and can_view()` — deliberately narrower than review_queue: the student cannot read their tutor's prep notes; verified both ways via REST against dev). Entry points: roster-row "Session" pill + student-page header link. Live-verified in dev end-to-end: workspace renders on seeded student1, saving a note re-anchors the prep window same-request, student hitting the route bounces to /dashboard. Found & fixed while verifying: **dev seed drift** — five dev `questions_v2` rows carried legacy skill codes (`LEQ`/`QUA`/`FUN`) that missed the `curriculum_units` join (dev-only; prod's 29 tuples all match), remapped to `H.A.`/`P.B.`/`P.C.` so coverage/mastery joins work in dev **Retired 2026-12-08** (see "Student page tabs as routes"): the route redirects to the student page and its coverage table is that page's Coverage tab |
| Phase 5 manager layer | In progress | — | 5.2 shipped 2026-08-14; 5.1 coaching channel, 5.3 team-scoped home, 5.4 readiness open |
| 5.2 tutor effectiveness | **Done** | 2026-08-14 | **Per-tutor effectiveness signals on the Teachers tab.** New RPC `get_tutor_mastery_movement(p_teachers, p_days, p_test_type)` (migration `20260814120000`, **applied to dev + prod 2026-08-14**, owner-authorized) — the orthogonal cut to `get_roster_skill_trend`: same set-wise SECURITY INVOKER wrapper over `get_skill_mastery_asof` at the window edges, grouped per tutor across their `teacher_student_assignments` roster, counting **only (student, skill) pairs with new attempts inside the window** so untouched skills don't dilute the average toward 0 (first-touch counts as movement from 0, matching the trend RPC). `lib/tutor/effectiveness.ts` (pure, unit-tested: completion/adherence rollups + composition) + `lib/tutor/load-team-effectiveness.ts` (one Promise.all: RPC + windowed `assignments_v2`→junction completion + active-plan adherence via the shared `computeAdherence` — one home each, per the roster-page precedent; every source best-effort). Teachers-tab cards gain a second metrics row: mastery Δ with students-measured, completion % with x/y done, and adherence pills (on track / ahead / behind / not started / no plan), under a **"signals, not rankings"** section note (n = 7 tutors). **Score delta deferred**: no windowed predicted-band history exists and practice-test superscores are too sparse — mastery movement is the honest windowed signal. Live-verified in dev as a real manager persona: card showed ▲ +6.5 · 2 students, 27% (3/11 done), 2 behind · 2 no plan — every number hand-matched against SQL; INVOKER semantics verified both ways (a student-claims call returns only the caller's own 1-student slice — no cross-student exposure). Found & fixed while verifying: dev drift — the bluebook scoring-study migration (`20260813140000`) had never been applied to dev (applied 2026-08-14), and dev had no manager persona (seeded `manager@test.studyworks`, managing the seed teacher). Manager consumer of `feature_efficacy` instruction gaps still rides with 5.3's team home **2026-11-05:** the Teachers-tab cards became a sortable table — Students, Practiced · 7d, Accuracy · 7d (`get_roster_weekly_trend` per roster), Plans behind (the adherence rollup's `behind`), Overdue work, **Mastery Δ · 4wk** and **Done · 4wk** (the signals above), Own training — with check-in flags (fewer than half the roster practiced in 7 days, or more than five overdue assignments; `lib/tutor/team-checkin.ts`) and a "Worth a check-in" note per flagged teacher. The per-status adherence pills become a one-line breakdown under the behind count (on track · ahead · not started · no plan). |
| 6.1 sidebar shell | **Done** | 2026-07-16 | PR #194, behind `sidebar_shell` (dev `all`). **Production rolled out 2026-07-17**: flag migration applied, staged `staff` (manager persona live-verified), then `all` same day (student persona live-verified). **Footer countdown/streak strip shipped 2026-08-01**: `SidebarFooterStrip` in the reserved footer slot — days-to-test (plan date wins over profile date, dashboard precedence) + daily practice streak via new RPC `get_practice_streak` (migration `20260801100000`, applied to dev; gaps-and-islands walk over UTC attempt days, algorithm lifted from the Lessonworks sync, verified against synthetic day sets). Student layout feeds it in the same Promise.all that gates the Today nav item | **Student shell refresh 2026-11-03**: sidebar SAT/ACT switch (cookie, URL `?test=` wins), nav counts (Review due, Assignments late), footer as tiles, shared `PageHeader`; see the §6.1 note
| 6.2 design language / runner spec | **Done** | 2026-08-01 | **Runner spec written** (`docs/design/runner-spec.md`, Living): parity-locked vs brand-adjustable, echo-vs-parity distinction, style-file map, housekeeping rules. Key discovery en route: the runners use **zero** globals.css — both are fully CSS-module + next-tokens styled, so every "runner" section in globals.css was dead code; **~2,475 lines deleted** (old `.ptSession*` Bluebook chrome, global `.option`/map/tool-tabs/pt-landing/pt-teacher/pt-results blocks — verified 0 references before deletion), taking globals.css 8,252 → ~5,800 lines and removing the last `#dbeafe`-era blues wholesale. **One accent shipped**: legacy `--accent` family now aliases `--color-app-primary` (navy); every `#4f7ce0`/`#2563eb`/`#1d4ed8`/`#4f46e5` literal retired across app+lib (math-subject contexts → `--color-subject-math` + color-mix tints; links/buttons → app-primary; indigo `#4338ca` badges → tile-violet; emails keep literals but now navy `#102a43`); undefined-but-referenced `--color-app-accent-bg` finally defined; wordmark gold tokenized (`--color-gold-wordmark: #bf8700`) and the inline wordmark references tokens. **`--s1..--s5` collision closed** (globals' dead 6/10/14/18px duplicates removed; next-tokens' 4-based scale is the one source). **Rounded-card language applied**: `--radius-card` 0→`--radius-lg`, `--shadow-card` none→`--shadow-sm`, stacked `.card + .card` corners squared at the seam via `:has`. **Emoji icons retired** in Help (13 article icons → IconTile SVG palettes) and the dashboard help banner. Verified: typecheck, 189/189 unit, hygiene ratchet, production build, live visual pass in dev (dashboard, help hub/article, practice start, practice runner unchanged) |
| 6.2b brightening (Option A) | **Done** | 2026-12-09 | Owner picked "Option A" from the brightening mockups. **Primary is now deep brand cyan** (`--color-app-primary: #0877b8`, 4.9:1 under white text; bright `--color-brand-cyan` only on fills); navy stays the text/heading ink and the logo color. Semantic success/danger/amber went from muted pastels to clear AA-passing tones. **Page ground is white** (`--bg`), the gray backdrop is gone; sidebar active link is cyan-soft. **Every color literal moved into `next-tokens.css`** (~2,000 literals across 165 files snapped to a neutral + extended palette scale, rgba → `color-mix` on a token), and `scripts/check-code-hygiene.mjs` now fails CI on any color literal outside the token file (allowlist: emails, OG image, logo, standalone error HTML, Excalidraw configs). **Dashboards and lists go full width** up to `--page-max-wide` (1720px); reading surfaces (runners, lessons, help) keep their own caps. This is the groundwork for user-selectable themes (a theme = an override of the token set). |
| 6.3 access & comfort | **Done** | 2026-08-01 | Pinch-zoom restored (`maximumScale` cap deleted from the root viewport export); `:focus-visible` extended to the shared `Button` primitive, QuestionMap cells, runner nav/mark buttons, and — the worst case — MCQ option labels (the radio is sr-only-hidden, so keyboard focus rendered *nothing*; now `.option:focus-within` + `:has(:focus-visible)` ring the label); roster inputs upgraded from `:focus` to `:focus-visible`. Width breakpoints added to the three most-used, least-covered surfaces: practice runner chrome (720/560px — tighter header, wrapped toolbars, meta line hidden), test runner chrome (Bluebook regions untouched, spacing compressed), roster table (tighter cells; the wrap already scrolled) |
| 6.3b instant-next runners | **Done** | 2026-08-03 | **Activity prerender shipped**: the practice runner's ±1 prefetch cache (which already held the next question's full watermarked payload client-side) now also resolves into state, and the visible question + a hidden pre-render of N+1 live in a keyed array of `<Activity>` panes inside the answer form — on Next, the hidden pane's key becomes the visible key, so React flips the SAME subtree from hidden to visible with zero remount (live-verified by tagging the hidden DOM node and observing it become the visible question; the pipeline refills with N+2 immediately). No new content exposure: identical bytes were already in the prefetch cache, deliberately N+1 only. **Mark-for-review converted to `useOptimistic`** (auto-revert replaces the hand-rolled flip-then-rollback; the practice runner's submit stays transition-pending — grading can't be faked client-side). **View Transition scoped**: the question card carries `view-transition-name: sw-question` so the cross-fade animates the card as its own group while chrome stays still; kept on the stable `document.startViewTransition` API rather than React's `<ViewTransition>` (still behind Next's experimental flag — deliberate deviation, revisit when it stabilizes). **Test runner converted 2026-08-03**: position moved out of the URL segment into client state — Next/Back/jump are now state swaps fed by a new shared loader (`lib/practice-test/load-test-question.ts`, one canonical query path for the server page and the `loadTestQuestionAction` Server Action, mirroring the practice runner's loader split), with a ±1 payload prefetch cache, hidden-`<Activity>` prerender of N+1, `useOptimistic` mark, `sw-question` view transition scoped in `TestRunner.module.css`, and `history.pushState` keeping the URL deep-linkable (popstate handled; refresh re-enters via the server page). Free wins from no-remount: cross-outs and the module-scoped Desmos panel now survive navigation, and the timer interval never resets. A client-side form overlay (latest local answer per position) beats prefetched payload snapshots, closing the race where Back could show a pre-save state; navItems are client-patched so stale prefetches never overwrite pill status. Leaving the module (review, next module, results, pause) is still a real `router.push`; content exposure unchanged (same watermarked bytes `router.prefetch` already warmed, hints still never selected). Live-verified end-to-end on the seeded test: instant flips with no island remount, durable saves across hard refresh, pause at client-state position + resume, timer-expiry auto-submit → adaptive next module |
| 6.5 dialog & skeleton polish | **Done** | 2026-08-03 | **Native `window.confirm` retired app-wide**: new `lib/ui/ConfirmDialog.tsx` — a promise-based `useConfirm()` hook over the native `<dialog>` element (focus trap, Escape, `::backdrop` free; Cancel-first focus; `tone: 'danger'` maps to the Button danger variant; 140ms pop entrance gated on reduced-motion). All 23 files / 27 call sites converted (student, tutor, admin surfaces + one unlisted bare `confirm` found in DesmosBlockEditor); form-submit guards use a confirmedRef + `requestSubmit()` re-trigger since async confirm can't hold `preventDefault`. Live-verified on the test runner's Save & exit (cancel + confirm paths) and a tutor delete flow. **Test runner gets a Suspense skeleton**: `lib/ui/TestRunnerSkeleton.tsx` + `loading.tsx` on the `[position]` route — module entry/transition/refresh now lands on the Bluebook shell's own silhouette instead of the dashboard-shaped group `PageSkeleton` (in-module Next/Back never hits it; §6.3b client nav). Same shimmer family as Page/Runner/Dashboard skeletons. **Two-pane washes removed** (owner preference, same day): cream passage wash + soft math-blue Desmos wash deleted from QuestionRenderer and PresenterMode; dead `--bg-paper` / `--color-subject-*-soft` tokens dropped; runner-spec updated |
| 6.5b data-table fit in two-column | **Done** | 2026-08-03 | Owner-reported: RW questions with data tables forced tedious left/right scrolling in the passage pane (69 of 1,686 published RW questions carry tables; none have fixed widths — the pane was just too narrow for 4-column min-content). Fix in QuestionRenderer, three cooperating parts: **(1)** stimuli whose HTML carries a `<table>` flag the card (`data-stimulus-table`) and get a `1.5fr : 1fr` split at ≥820px — prose-only questions keep the deliberate 50/50; **(2)** stimulus-column cells compress before the `overflow-x` scrollbar engages — `overflow-wrap: anywhere` on `td` (factors into min-content so table layout can squeeze long tokens), `break-word` on `th` so header words become column floors and headers wrap at word boundaries; a container query (the column is an inline-size container) tightens cell padding under 600px pane width; **(3)** tables claim the full pane before breaking words (`width: max-content; max-width: 100%`) and QTI `<figure>` wrappers lose their 40px UA side margins. Verified against the bank's worst case (RW-00194 corn-vocabulary table, real prod content on a dev seed row, reverted after): zero horizontal scroll from 820px stacking breakpoint upward; 50/50 confirmed intact without the flag. Landed across PR #254 (intermediate, swept in by a concurrent session sharing the checkout) + the follow-up refinement PR |
| 6.5c draggable pane divider | **Done** | 2026-08-03 | The reading two-column boundary is now a draggable divider — a Bluebook parity *addition* (real Bluebook's reading view has one). Ported presenter mode's calculator-divider pattern into the shared QuestionRenderer: 10px hit area with 1px line + pill handle, pointer-captured drag writing `--sw-pane-split` directly during the drag (state commits once on release), ←/→ ±4% on the focused separator with `role="separator"` + aria-value semantics, 25–70% clamp, double-click resets to the stylesheet default (even split, or the 6.5b 1.5fr data-table split — the CSS var's minmax fallbacks reproduce the static defaults when unset, so nothing changes until a student drags). Width persists in `sw:qr-pane-split` and follows the student across both runners and review/report surfaces. Divider hidden below the 820px stacking breakpoint. Live-verified in dev end-to-end: drag/clamp/persistence-across-reload/keyboard/reset, prose 50/50 and table 60/40 defaults intact, focus ring per §6.3 conventions. **Extended to the Desmos slot layout same day**: math questions with the calculator open get the same divider under a separate preference key (`sw:qr-calc-split` — calculator width and passage width are independent choices). The slot grid's open/collapse templates moved from fr to three %-based tracks in both states so the toggle animation still interpolates (live-verified mid-transition); while collapsed the divider stays mounted for track parity but goes zero-width and inert (aria-hidden, no tab stop, no pointer events); the grid transition is suspended during drags so the animated tracks don't rubber-band the handle |
| 6.4 first-run wizard | **Superseded** | 2026-09-15 | Replaced by the onboarding intake in `student-onboarding-and-plan-redesign-2026-09.md` (Phase 1): the diagnostic session is gone; the wizard now branches on prep level and intent and builds a phased plan. Original entry kept for the record: `/welcome`: stateless step machine (goal → quick diagnostic → build/activate plan), every visit derives the step from data so it survives leaving mid-flow. Diagnostic = a balanced cross-domain practice session (`lib/plan/diagnostic.ts`, tested) through the normal runner; finishing it feeds the new `snapshot_student_skill_mastery` DB function (applied to dev + prod) so the first plan reflects diagnostic performance immediately. Skippable (`?skip=1`); entry points: dashboard callout when no active plan + Today empty state. Verified live in dev: first task matched the diagnostic's weakest skill |

Dev-environment notes that affect local testing: studyworks-dev has
`sidebar_shell='all'`, the 29-row `curriculum_units` seed (completed
2026-07-16 — the committed migration's seed had never been applied
there), an active 48-task test plan on student1, the seed teacher
marked `subscription_exempt` (Studyworks marker; required by the
teacher e2e suite), and — since 2026-07-16 — production's
`on_auth_user_created` profile trigger (it never came over with the
schema dump, so dev signups used to create auth users with no
profiles). Dev's `entitlements_gate` is `on` (left soaking since the
2026-07-17 prod flip). Known dev seed drift: the demo accounts
(`demo.student@`/`demo.tutor@studyworks.demo`) are mis-seeded — role
`practice`, not `subscription_exempt`, no entitlement — so the local
`screenshots` Playwright project (marketing captures + demo-readonly)
fails with a bounce to /subscribe under legacy AND gate paths alike
(A/B-verified 2026-07-17, pre-existing, not a gate regression). CI is
unaffected (it runs only the auth specs). Fix is re-seeding dev's demo
accounts to match production's (role + exempt flags). A second seed
drift was found and **fixed 2026-07-31**: five dev `questions_v2` rows
used legacy skill codes (`LEQ`/`QUA`/`FUN`) that don't exist in
`curriculum_units`, so coverage/plan-input joins silently missed them;
they're remapped to `H.A.`/`P.B.`/`P.C.` (prod was never affected —
its 29 question tuples all match the curriculum). Since 2026-08-14 dev
also has a **manager persona** — `manager@test.studyworks` (id
`8888…`, standard dev password) managing the seed teacher via
`manager_teacher_assignments` — so the Teachers tab renders real data
under manager RLS; the same day dev caught up on two missed
migrations (`20260813140000` bluebook scoring study,
`20260810090000` act_attempts can_view).

## Purpose and method

This plan maps the path from the platform as it exists today to the
aspirational model: an application that gives an **independent student
the focus and clarity of working with a skilled tutor**, and gives a
**fresh or undertrained tutor the tools to partially replicate a master
tutor's intuitive, experience-based decision-making** — planning,
diagnosis, prioritization, and instructional judgment.

Every "current state" statement below was verified directly against the
codebase and the **production database schema and row counts** (July
2026). Nothing here relies on claims made in the repo's own planning
documents. Where those documents turned out to be wrong, this plan says
so explicitly (see "Corrections to the record").

### Verified current state (the short version)

This table is the **2026-07-12 baseline snapshot** the plan was written
against — where the Status ledger above records later delivery, the
ledger wins (e.g. study-plan tables, CI enforcement, and the sidebar
now exist). Row counts are as of 2026-07-12 — production is live and
counts drift daily; treat them as scale indicators, not invariants. DB
*objects* (functions, views) must be verified against the live
catalog (`pg_get_functiondef` via MCP), never against repo migration
files — the directory is not a faithful mirror (see
`supabase/migrations/README.md`).

| Fact | Evidence |
|---|---|
| 66 students, 7 tutors, 2 managers, 1 admin in production | `profiles` row counts |
| Practice loop is the living product: ~21.5k attempts, 568 sessions, 223 assignments, 129 v2 test attempts | production row counts |
| **Lesson system has zero student usage**: 4 lessons, 93 blocks, **0 `lesson_progress` rows** | production row counts |
| 3,430 `questions_v2` rows (3,381 published/not-broken/not-deleted) with inline taxonomy (`domain_code`, `skill_code`, `difficulty` 1–3, `score_band` 1–7); 29 distinct (domain, skill) tuples. SAT-only — ACT questions/attempts live in the parallel `act_questions`/`act_attempts` tables | production schema + counts |
| No study-plan tables, columns, or UI anywhere | migrations + `lib/types/database.ts` + full-tree grep |
| No spaced-repetition scheduler; only recency-weighted ranking (`lib/practice/weak-queue.js:186-190`) and flashcard weighted-random (`FlashcardReviewInteractive.jsx:18-30`) | code |
| No per-skill time-series anywhere; all skill aggregates are current-window, computed live (`get_roster_skill_performance`, `get_student_dashboard_stats`) | migration SQL |
| Mastery model exists **only** in `lib/mastery.js` (invoked solely by the Lessonworks sync); never persisted. The **live** `get_student_dashboard_stats` returns plain correct/total per skill — **no mastery computation**. (A repo migration file carries a mastery variant, but production's function was later replaced; verified via `pg_get_functiondef` 2026-07-13.) | live DB catalog + code |
| No hint/scaffold field on `questions_v2`; feedback is binary reveal-after-submit | schema + `PracticeInteractive.js` |
| No weak-skill → lesson recommendation path; the join key exists (`lesson_topics(domain_name, skill_code)` shares the `questions_v2` code space) but is used only for display chips | code |
| **Lesson branching DOES run for students** — `on_correct_block_id` / `on_incorrect_block_id` / `rejoin_at_block_id` in `lesson_blocks.content` JSONB, executed by `lib/lesson/runtime-navigation.mjs` via the student's `LessonSlideshow` | code |
| Assignment types: server accepts `questions`, `practice_test`, `lesson`, `lesson_pack` (`actions.ts:91`); UI offers only three — `lesson` is a latent path | code |
| Bluebook upload writes full item-level attempt data but triggers no plan/recommendation step; does not touch `profiles` | `upload-bluebook/route.js` |
| Vercel functions in `iad1`; production DB in us-west-2; ~7–11 serial DB round-trips per submit; zero data caching (`cache=MISS` on all logged requests) | Vercel deployment metadata + production logs + code trace |
| Vestigial schema in production: `classes`/`class_enrollments`/`class_invites` (0 rows), `profile_cards` view (0 rows); the 11 `stg_*` staging tables found by the audit were dropped 2026-08-10 | production schema |
| Live but unintegrated: `sat_vocabulary` (991 words) + `sat_vocabulary_progress` (23 rows) | production counts |
| 42 of 151 migration files lack timestamp prefixes (apply order ambiguous) | `supabase/migrations/` listing |
| CI runs lint + build only — no `tsc --noEmit`, no e2e auth specs, no unit-test runner | `.github/workflows/ci.yml` |

### Corrections to the record

Two claims in the repo's docs are contradicted by code and must not
inform future decisions:

1. `docs/lesson-builder-feature-audit-2026-04-25.md` says learner-side
   branching doesn't work. **It does.** The student viewer executes
   authored branch/rejoin logic today. The audit doc and the stale
   header comment in `lib/ui/LessonSlideshow.jsx:1-7` should be updated.
2. `docs/authorization-matrix.md` enumerates many `/api/admin/*` and
   `/api/teacher/*` routes that no longer exist (logic moved to Server
   Actions). The matrix needs regeneration before it's used for any
   security reasoning.

---

### Relationship to the greenfield plan

`docs/greenfield-build-plan.md` (a recent restart-from-scratch
exploration; the continue-vs-restart decision landed on continue) was
mined for this plan. Adopted items are marked *(greenfield …)* where
they appear: the entitlement gate (1.5), attempt context columns
(1.6), item stats + mis-key audit (1.7), bank quality gates (1.8),
question-edit integrity decision (1.9), predicted score band (Phase 1
acceptance), content efficacy (3.5), instant-next runner work (6.3b),
and CI migration replay (cross-cutting standards). Deliberately NOT
adopted: Zod-at-every-boundary and strict-TS-everywhere (incremental
policy wins on a live app), the unified `supervision` edge table (two
working junction tables; migration buys nothing), the full seeding
pipeline (bank is live; only its validators carry over), and the
offline sync queue (backlog, not a phase).

## The organizing idea: build the judgment layer

The platform already **measures** well (item-level attempts, taxonomy,
mastery math, roster RPCs) and **delivers** well (practice sets,
adaptive tests, assignment reports). What separates it from a master
tutor is **judgment**: knowing what a student should do *today*, why,
in what order, and when to revisit. Every phase below either builds a
piece of that judgment layer or clears the ground for it.

Dependency spine:

```
Phase 0 (feel & trust)        — independent, do first
Phase 1 (knowledge model)     — data layer everything else consumes
Phase 2 (plan engine)         — consumes Phase 1
Phase 3 (pedagogy loop)       — consumes Phases 1–2
Phase 4 (tutor cockpit)       — consumes Phases 1–3
Phase 5 (manager layer)       — consumes Phases 1–4
Phase 6 (sidebar UI + design unification) — can start in parallel with
         Phase 1; must land before Phases 2–4 ship their new surfaces
         so new features are born into the new shell, not retrofitted
```

At production scale (76 users), schema migrations are cheap **now**.
That is a strategic window: land the data-model phases before growth
makes them expensive.

---

## Phase 0 — Feel and trust (1–2 weeks)

Nothing else in this plan matters if the core loop feels tedious and
the data layer can't be trusted. All items are verified defects with
known fixes; none change product behavior.

**P0.1 Region colocation.** Add `"regions": ["pdx1"]` to `vercel.json`
(same region as the us-west-2 database). Later, when a maintenance
window allows, migrate the database to us-east-2 (where the user base
and the org's other Supabase projects already are) and flip functions
back to `iad1`.

**P0.2 Submit-path latency** (`lib/practice/session-actions.ts`):
- Fire-and-forget `markAssignmentCompletedIfDone` (currently awaited;
  adds 4 serial queries to every assignment submit).
- Parallelize the question fetch and duplicate-attempt check.
- Take the Upstash rate-limit HTTP call off the hot path.
- Same treatment for `recordItemAnswer` in the test runner and the
  `time-ping` route.
Target: submit round-trip under ~200 ms perceived.

**P0.3 Report de-waterfall** (`lib/practice/build-session-review.js`,
`lib/practice-test/load-test-results.js`,
`app/(tutor)/tutor/assignments/[id]/report/page.js`):
- Collapse the sequential note/tag/desmos tails into one `Promise.all`.
- Stop serializing every question's full HTML + rationale into the
  initial payload; lazy-load question bodies (the `loadQuestionAction`
  pattern already exists).
- Add `<Suspense>` so the score strip streams before question content.
- Narrow the `revalidatePath('/tutor'|'/practice', 'layout')` calls in
  the note/tag/desmos actions to specific paths.

**P0.4 Assignment-creation load.** Replace the unbounded
`student_practice_stats` view read with a profiles-only projection (or
typeahead), and cache taxonomy/test/lesson-pack lists with
`unstable_cache` + tags.

**P0.5 CI enforcement.** *Mostly done (2026-07-13).* The
`lint-and-build` CI job now runs `npm run typecheck`, `npm run
test:unit`, the code-hygiene ratchet, auth-matrix freshness, and
script syntax-checks. The auth-boundary e2e job (`e2e-auth`) exists but
is **secret-gated and dormant**: it reports itself *skipped* (not
green) until `E2E_SUPABASE_URL` / `E2E_SUPABASE_ANON_KEY` /
`E2E_SERVICE_ROLE_KEY` are configured on the repo. The stale fixtures
were **rewritten against the generated matrix on 2026-07-13**
(`tests/e2e/helpers/fixtures.ts` + the `api-auth.*` specs now target the
real 15-route HTTP surface + page-level role boundaries; role-gating
that moved to Server Actions is covered at the page level, not by URL).
*Update 2026-07-15: the gate is live.* studyworks-dev was seeded, the
three E2E secrets configured, and the suite greened end-to-end (PRs
#191–#193: Node 22 + login-form labels + layout auth; the teacher
subscription-gate bypass in proxy.js; the student2 not-on-roster seed
fix). The e2e-auth job now enforces the auth boundary on every PR.

**P0.6 Public surface hardening.** `crypto.timingSafeEqual` for the
external API key; per-consumer rotatable keys; wire `lib/api/rateLimit`
onto `app/api/public/*`, `app/api/external/*`, and `app/api/signup`;
add per-student authorization to `external/score-report/[attemptId]`.

**P0.7 Hygiene.** Migration ordering: verification against
production's `schema_migrations` showed the problem is bigger than
the 42 bare filenames — only 6 of 151 local files match tracked
versions (tracking began 2026-04-20; everything earlier was applied
by hand under different stamps). Renaming files would deepen the
drift, so the fix is a **baseline reset** (dump schema → archive the
directory → `migration repair`), documented in
`supabase/migrations/README.md` and scheduled as its own operation.
Fold the vestigial-object drops (`classes`/`class_enrollments`/
`class_invites`, `profile_cards`) into that reset, after an
archival export (the `stg_*` tables were already dropped 2026-08-10,
`20260810131605_drop_stg_staging_tables.sql`). Also: scrub stale comments describing the retired v1
id-translation map and UI-version switch; add audit-parity logging to the raw `createServiceClient()`
call sites the wrapper can't serve (demo-tour loaders, cron); fix the
README; regenerate the authorization matrix; **rewrite the
getting-started tutorial and Help copy to match the shipped app**
(it currently tells students to click tabs that don't exist).

---

## Phase 1 — The knowledge model (2–3 weeks)

Everything a master tutor "just knows" about a student reduces to three
questions the data layer currently cannot answer: what has this student
covered, how strong are they *per skill over time*, and what does the
syllabus expect. This phase creates those facts once so every later
feature reads instead of recomputes.

**1.1 Persist mastery as a time-series.** New table
`skill_mastery_snapshots(student_id, test_type, domain_code,
skill_code, snapshot_date, mastery, attempts_count, correct_count,
avg_difficulty)` — `test_type` because SAT attempts live in `attempts`
and ACT attempts in `act_attempts`; the snapshot job reads both.
Populated by a nightly job (Supabase scheduled edge function or
`pg_cron`). The mastery formula exists **only** in `lib/mastery.js`
(the live `get_student_dashboard_stats` computes plain accuracy —
verified against the live catalog 2026-07-13, correcting an earlier
claim here that a SQL twin existed). So: port the JS formula to SQL
fresh, pin both implementations to a **shared test vector** (unit
tests on the JS side; a fixture query on the SQL side), and keep
`lib/mastery.js` as a thin verified mirror or retire it once callers
move. Backfill from the ~21.5k historical attempts so trends exist on
day one.
- Unlocks: per-skill trend charts, "improving least" answers, tutor
  effectiveness metrics (Phase 5), plan re-pacing (Phase 2).

**1.2 Define the curriculum.** New table `curriculum_units(id,
test_type, domain_code, skill_code, title, sequence, expected_minutes,
mastery_threshold, prerequisite_unit_ids uuid[])` seeded from the
existing taxonomy (`lib/practice/sat-taxonomy.ts` mirrors the live
`questions_v2` tuples; `skill_learnability` provides an initial
difficulty-to-learn signal). This is deliberately a thin overlay — the
taxonomy already exists; what's missing is *sequence, expectation, and
prerequisite structure*, which is exactly the master tutor's syllabus.

**1.3 Compute coverage.** View or RPC `get_student_coverage(student_id)`
joining `curriculum_units` × `skill_mastery_snapshots` (latest) ×
attempt counts → per-unit status: `not_started / in_progress /
practiced / mastered / decayed`. "Decayed" = mastery snapshot dropped
N points from its peak — the retention signal spaced repetition
(Phase 3) will consume.
- Directly answers tutor question (2) "covered vs. remaining" and
  feeds the student's progress map.

**1.4 Content-coverage audit.** One-time report: questions and lessons
per curriculum unit (the bank has 3,381 published questions; distribution by
skill must be verified, and units with thin coverage flagged as content
debt for Phase 3's content workstream).

**1.5 Entitlement as a first-class gate** *(adopted from the
greenfield plan §2.6/Phase 1)*. Authorization already has one home
(`can_view()`); licensing does not — subscription checks live ad hoc
in `proxy.js`. Before the plan engine and SRS ship tier-gated
features, build the second gate: an `entitlements` table separating
**plan** (preview/standard/full) from **source** (stripe / sponsored /
trial / manual), a `has_plan(uid, min_plan)` SQL function, and
`requirePlan()` / `<Gated>` helpers. Encode the sponsored model (your
tutoring company's students ride free via the roster edge) and define
the **lapse policy** for students who leave a roster — currently
unanswered anywhere. Migrate the existing `subscriptions`/
`subscription_exempt` checks onto the new resolver.

**1.6 Attempt context columns** *(greenfield §5.4)*. Add
`context_type` (practice | test | assignment | lesson | review) and
`context_id` to `attempts`, backfill from existing session/assignment
linkage, and write both on every new attempt. Replaces the fragile
session-window inference in `markAssignmentCompletedIfDone` with a
direct query, and gives Phase 2 adherence and Phase 3
lesson-embedded practice their attribution key.

**1.7 Item statistics + mis-key audit** *(greenfield §5.5 + Phase 2
appendix)*. Build `item_stats` (empirical p-value, distractor
distribution, discrimination, avg time) from the existing 21.5k
attempts. Run the **answer-key cross-check** once as an audit — flag
any question whose keyed answer has p-value ≈ 0 or where high
performers prefer a distractor (the classic mis-key signature) — then
keep it as a scheduled report. Surface item stats to authors in the
admin question views.

**1.8 Bank quality gates** *(greenfield Phase 2 appendix, applied to
the live bank)*. A re-runnable `scripts/validate-bank.mjs` over the
3,381 published questions: every math fragment renders under KaTeX,
every referenced figure resolves, MCQ has exactly one key, SPR has a
valid accepted value, taxonomy present. Failures quarantine via the
existing `question_availability` table rather than deletion.

**1.9 Question-edit integrity — decision required** *(greenfield
§5.2)*. v2 dropped question versioning, so editing a published
question silently rewrites history under existing attempts — and the
AI-drafts pipeline makes edits routine. Decide between: (a) full
versioning (attempts reference the version seen — heavy retrofit),
(b) snapshot-on-edit for published questions, or (c) minimum viable:
`content_updated_at` + report-level "edited since attempted" flags.
Do not leave it silent.

Acceptance: a single RPC returns, for any student, a per-skill list
with current mastery, 4-week trend, coverage status, and question/lesson
availability — in one query. Additionally: a **predicted score band**
(via `score_conversion`) is computable per student — this becomes the
student dashboard's headline number and the plan engine's progress
denominator.

---

## Phase 2 — The plan engine (3–4 weeks)

The single largest gap against the stated vision, for both roles. A
student with a goal and a date gets a living plan; a tutor gets the
generator a master tutor carries in their head.

**2.1 Schema.** `study_plans(id, student_id, created_by, test_type,
goal_score, test_date, starting_score, status, config jsonb,
created_at, updated_at)` and `plan_tasks(id, plan_id, week_index,
scheduled_date, task_type, payload jsonb, status, completed_at,
completed_via)` where `task_type ∈ {lesson, drill, review, practice_set,
full_test, vocab, flashcards}`. Tasks reference existing objects
(lesson ids, filter criteria in the same shape `practice_sessions.
filter_criteria` already uses, test ids) so completion detection can be
automatic: finishing the linked session/lesson/test marks the task.

**2.2 Generator.** Deterministic first, model-assisted later:
1. Establish baseline per skill (latest snapshots; if none, require a
   diagnostic — see 2.4).
2. Compute the gap to `goal_score` using the existing
   `score_conversion` data to translate score → needed-correct →
   per-domain targets.
3. Allocate weeks across curriculum units weighted by (gap ×
   learnability × score-band leverage), front-loading lessons for
   weak-but-learnable units, inserting a full practice test every N
   weeks (the existing `StudyCountdown.js` mock-biasing heuristic is a
   seed for the taper logic), reserving recurring review slots that
   Phase 3's SRS will fill.
4. Emit weekly plan → daily tasks sized to the student's declared
   weekly hours (new `study_plans.config` field, asked at creation).

**2.3 Student surface: "Today".** The new sidebar's anchor item
(see Phase 6). Shows today's 1–3 tasks with one-tap starts, why-this
copy, week progress, and the countdown. This is the
focus-and-clarity deliverable for overwhelmed students: the app opens
to *what to do next*, not a menu.

The why-this line names the CAUSE, never a mastery shortfall
(revised 2026-08-06). The original design said "40 points of
headroom" — an undefined term on a scale students read as accuracy,
and a misleading one: mastery is damped by a volume factor
(`lib/mastery.ts`), so in production the shortfall mostly tracked how
little a skill had been practiced rather than how well it was going.
At 1–3 attempts — 7,445 of ~14k skill rows — average mastery was
10–28 against an implied accuracy of 75–77%. The generator now stores
a reason code (`payload.why_code` + `why_attempts`) and
`lib/plan/task-labels.ts` owns the sentence, so copy changes never
need a payload backfill; rows written before the code are upgraded at
render time, banded by the stored headroom magnitude. A collapsed
"How progress is measured" disclosure at the foot of /today explains
the score for students who want it — native `<details>`, so the page
stays free of client islands.

**2.4 Tutor surfaces.**
- **Intake wizard** on the student page: upload Bluebook/official
  scores → set target + date → review the generated plan → adjust →
  activate. Composes the existing upload route, `OfficialScoresCard`,
  and the generator; replaces today's à-la-carte setup.
- **Plan editor**: drag tasks between weeks, swap units, regenerate a
  week, add manual tasks. Tutor edits set `plan_tasks.source =
  'tutor'` so regeneration never clobbers human judgment.
- **Adherence**: completion vs. schedule per student and per roster —
  answers tutor question (4) with a real signal (on-track / behind /
  ahead), not per-assignment due-date pills.

**2.5 Re-pacing.** Weekly job compares snapshot trajectory to the
plan's implied trajectory; drift beyond a threshold triggers a
regeneration proposal (student sees "your plan was updated"; tutor gets
an approval queue item for tutored students). Self-serve students get
auto-apply; this is the app acting as the tutor.

Acceptance: a brand-new self-serve student can go signup → diagnostic →
goal/date → generated plan → first task in under ten minutes with no
human involvement; a tutor can produce the same for a new client in one
sitting from a score report.

---

## Phase 3 — Pedagogy in the loop (3–4 weeks, parallel content workstream)

**3.1 Spaced repetition, for real.** New table `review_queue(id,
student_id, item_type, item_ref, due_at, interval_days, ease,
lapses, last_result, last_reviewed_at)` with `item_type ∈ {question,
skill, flashcard, vocab}`. SM-2-lite scheduling: wrong answers enqueue
at 1–2 days; correct reviews expand the interval; "decayed" coverage
states (Phase 1.3) enqueue skill-level micro-drills. Sources unify what
already exists: the weak-queue's priority logic becomes the *intake*
policy; `flashcards.mastery` ratings and `sat_vocabulary_progress`
migrate from weighted-random to due-date scheduling. Daily plan tasks
of type `review` (Phase 2) draw from this queue — spaced repetition
becomes a standing part of every plan rather than an opt-in page.

**3.2 Scaffolding.** Two mechanisms, both requiring authoring support:
- **Progressive hints**: add `hints jsonb` (ordered array) to
  `questions_v2` + the drafts pipeline; the *practice* runner offers
  "Need a nudge?" before reveal (the test runner stays hint-free —
  Bluebook parity, see 6.2); hint usage recorded on `attempts`
  (`response_json` already exists for structured metadata). Attempts
  with hints score partial weight in mastery.
- **Difficulty ramping**: drill builders (`weak-queue.js`
  `selectDrillQuestionIds`, session creation) order easy→hard within a
  skill and, on repeated misses, inject a lower-difficulty question or
  a lesson-check detour instead of marching on.

**3.3 Connect weak skills to lessons.** The join key already exists
(`lesson_topics(domain_name, skill_code)` shares the `questions_v2`
code space). Build `recommendLessonsForSkills()` and surface it in:
the Review hub ("Learn it first" next to each weak-skill drill), plan
generation (lesson before drill for weak units), and post-drill results
("You missed 4 transitions questions — here's the 10-minute lesson").

**3.4 Content production (the workstream that makes 3.1–3.3 real).**
Production has **4 lessons**. The infrastructure (builder, branching
runtime, JSON authoring format, validation script) is built and idle.
Plan: author one lesson per curriculum unit, weakest-coverage units
first (from the Phase 1.4 audit), using the existing AI-assisted drafts
pipeline (`admin/content/drafts` pattern) extended to lesson JSON, with
human review in the existing builder. Target ~40 units covered within
the phase; leverage the already-working branch/rejoin runtime for
check-remediation loops inside each lesson. Also author `hints` for the
top ~500 highest-traffic questions.
*(2026-08-18: the quality side of this workstream — check data,
item validity, Desmos gating, figures, voice — is planned in
`lesson-improvement-plan-2026-08.md`, from the review in
`lesson-suite-review-2026-08-18.md`.)*

**3.5 Content efficacy** *(greenfield §5.9)*. Once lessons are being
produced at volume, measure whether they work: pre/post accuracy per
lesson skill (`feature_efficacy`, materialized from mastery
snapshots), surfaced to authors and to the manager's
instruction-gap view (Phase 5). This is the feedback loop that keeps
the Phase 3.4 content investment honest.

Acceptance: a student's day can be "10-min lesson → scaffolded drill →
3 spaced reviews," generated automatically, with every element linked
by skill code.

---

## Phase 4 — The tutor cockpit (2–3 weeks)

Make a 60-minute session run through one composed surface instead of
page-to-page navigation, and give the undertrained tutor the master
tutor's prep sheet.

**4.1 Session workspace** (`/tutor/session/[studentId]`): one screen
composing what exists — student snapshot + per-skill trend
(Phase 1), plan adherence (Phase 2), latest assignment report, review
queue state, and quick actions (assign, note, drill). Add a **prep
card**: "Since last session: X sessions, mastery moved on these skills,
struggled with Y, plan is N days behind — suggested focus: Z." That
sentence is the experience-replication deliverable.

**4.2 Presenter mode.** Full-screen toggle on `AssignmentReport` and
`GroupAssignmentReport`: suppress app chrome (the sidebar shell makes
this trivial — the runner routes already opt out), larger type,
keyboard next/prev, reveal-all control. Wire the already-installed
Excalidraw as an annotation overlay.

**4.3 One-click authoring.** "Assign from weaknesses" on the student
page pre-fills the existing weighted skill picker from current weak
skills; assignment templates (`assignment_templates` table or a
`filter_criteria` snapshot library); "reassign to another student."
Resolve the latent `lesson` assignment type: surface it in the UI
(it becomes the natural unit of Phase 3 plans) rather than deleting it.

**4.4 Answer the six questions on one page.** Student header gets:
struggling-with (exists), progress (exists), **coverage** (Phase 1.3),
**adherence** (Phase 2.4), and the roster Performance page gains
**per-skill trend deltas** (Phase 1.1) so "improving least" is finally
a real, sortable answer — replacing the misleading lowest-current-
accuracy heatmap.

---

## Phase 5 — The manager layer (2 weeks)

The role model and RLS are already sound (`manager_teacher_assignments`,
`can_view()` with transitive visibility). What's missing is the content
of management.

**5.1 Coaching channel.** `tutor_feedback(id, manager_id, teacher_id,
category, body, related_student_id, related_assignment_id, status,
created_at)` + thread UI on `/tutor/teachers/[teacherId]` — the manager
equivalent of tutor→student notes. Categories align with training
assignments so feedback → assigned drill is one flow.

**5.2 Tutor effectiveness.** With mastery snapshots (Phase 1), compute
per-tutor rollups: average student mastery delta / score delta over a
window, adherence rates, assignment completion, plan quality signals.
Surface on the Teachers tab; label carefully as *signals, not
rankings* (n is small: 7 tutors).

**5.3 Team-scoped home.** Give managers a real landing view: team
strip, per-tutor cards, attention queue ("3 students behind plan under
Tutor A"). Separate "students I personally tutor" from "my tutors'
students" on Dashboard/Roster/Performance (today's union scope is
misleading; the Performance header literally over-claims "your
students").

**5.4 Readiness.** Replace the marketing-only "readiness" concept with
a computed signal from training-assignment completion + trainee test
scores (the data already exists on the teacher detail page).

---

## Phase 6 — Sidebar shell and design unification (2–3 weeks; start early, in parallel)

**Decision (owner): move all user types from the top navbar to a
sidebar layout.** Rationale: the top bar caps out at ~7 flat tabs
(students are already there), complex roles need grouped sections, and
students' other educational tools use sidebars — it's the familiar
pattern.

**6.1 The shell.** New `AppSidebar` in `lib/ui/`, swapped into the
three route-group layouts (`app/(student)/layout.js`,
`app/(tutor)/layout.js`, `app/(admin)/layout.js` — all currently mount
the shared `AppNav`, so this is one component + three layout edits).
`lib/ui/nav-links.js` stays the single source of truth, extended with
section grouping and icons (use the existing SVG `IconTile` system).
Structure:
- **Student:** Today (plan tasks — Phase 2 anchor) · Practice ·
  Review (absorbs Notes) · Learn · Progress · Help. Persistent footer:
  countdown + streak.
- **Tutor:** Teach (dashboard, roster, session workspace) · Assign
  (assignments, templates, lesson packs — currently orphaned off-nav) ·
  Analyze (performance, coverage) · Train. Persistent: student
  quick-switcher (the mid-session navigation gap).
- **Manager:** tutor sections + Team (Phase 5 home). **Admin:** content,
  users, config groups.
- Collapse to icon rail on narrow desktop; drawer on mobile; **runner
  and presenter routes suppress the shell entirely** (focus modes).

*2026-12-10 — lesson runner joins the focus modes.* `/learn/[lessonId]`
and the tutor lesson preview (`/tutor/lessons/[lessonId]/preview`) are
now in `isShellSuppressedPath`. `LessonSlideshow` takes a `runner` prop
that renders the practice runner's chrome: a top bar with the lesson
title, step progress, calculator toggle and Save & exit, over the
tinted runner wash. Save & exit drains the queued progress writes and
then leaves; the student resumes at the step after the furthest one
completed. The lesson report, the Learn catalog, and the admin
authoring previews keep the shell.

*2026-11-03 — student shell refresh.* The student sidebar now carries
one **SAT/ACT switch** under the logo (`lib/ui/SidebarTestSwitch.tsx`),
replacing the per-page "Choose a test" cards on `/practice/start`,
`/practice/tests` and `/practice/history`. The choice is stored in the
`sw_test_type` cookie — deliberately not a profile column, so it stays a
"last used" convenience rather than a stable identity fact (the concern
behind `architecture-plan.md`'s "SAT-first tabs" rule). An explicit
`?test=sat|act` in the URL still wins (`lib/practice/test-type-server.ts`),
so deep links keep working; SAT is the default. Nav links can carry
counts (`AppShell` `badges`): Review shows items due now, Assignments
shows open assignments past their due date. The footer strip renders as
two tiles (days to test, streak). Pages open with the shared
`lib/ui/PageHeader` (eyebrow · serif title · one-line purpose ·
actions); the dashboard is the first adopter, other student pages follow.
The flag-off `AppNav` fallback has no SAT/ACT switch — with
`sidebar_shell = all` in production it is not reachable by students.
`/performance` follows the switch too: the stat strip counts only the
chosen test, and the page splits into `?tab=` views (Overview · All
skills · Weekly trend · Daily activity · By difficulty). The tutor's
`/tutor/students/[id]/stats` renders the same view with SAT and ACT
together (since 2026-12-08 as the Statistics tab of the student page,
without the view's own header).
*2026-12-06:* the page is descriptive, not prescriptive — raw
statistics for tutors and for students who make their own choices;
"what next" belongs to the study plan. The "Work on these next" list
(and its module) is gone, and Mastery is deliberately not shown here. A
`?range=` switch — all time (the default), last 90 days, last 30 days
(`lib/practice/stats-view.ts`) — drives every number on the page. The
Overview shows SAT accuracy by domain × difficulty and the split
between practice and practice tests; All skills lists all 29 skills ×
difficulty, by domain or lowest accuracy first (`?sort=accuracy`). Both
read `get_student_skill_breakdown` through
`lib/practice/stats-breakdown.ts` and render with
`lib/practice/DifficultyBreakdownTable.tsx`: every cell carries the
answers behind it, and under 5 answers it shows the count alone. The
student's skill rows keep a quiet Drill link
(`/practice/start?skill=`); the tutor's view has none. ACT keeps its
section × category table (no difficulty split per category yet).
*2026-12-03:* in the SAT and ACT views, the Overview ends with the **SAT
vs ACT** card for a student with a total on both tests
(`lib/practice/SatActComparisonCard.tsx`); the tutor's Tests & scores
tab shows it too, with a SAT/ACT scale switch (`?scale=act`). It
converts with the official 2018 ACT/SAT concordance
(`lib/practice/sat-act-concordance.ts`; the College Board's copy wins on
the one row where the two publications differ, C2 row 40 → 530). It
compares like with like (official with official, practice tests with
practice tests, labeled as estimates), plots both tests on the chosen
test's scale only (never two y-axes), and names a stronger test only when
the two latest totals are within 45 days and at least 2 ACT / 70 SAT
points apart (`lib/practice/sat-act-comparison.ts`).
`/practice/history` filters by status (`?status=open|done`) and topic
(`?topic=`, matched in memory on each row's label group), lists open
sessions first (three shown, the rest folded), then finished sessions
grouped by day in `REPORT_TIME_ZONE` with only the newest day expanded.
"Load earlier sessions" widens the window (`?show=`, 50 at a time, max
500). Row labels come from `filter_criteria`
(`lib/practice/history-rows.ts`): the skill / domain for builder sets,
the assignment title, or the drill kind.
On phones (<768px) the student shell adds a **bottom tab bar**
(`AppShell` `tabs`, from `studentTabs()` in `lib/ui/nav-links.ts`):
Home · Plan · Practice · Review · More with an active plan, Progress in
Plan's slot without one. Practice stays lit across question sets and
full tests; any page outside the four tabs lights More, which opens the
existing drawer. Badges show as a dot (count in the accessible name),
and badges on drawer-only links dot More. With tabs, the top bar drops
the hamburger and carries the SAT/ACT switch. Fixed page widgets (help
nudge, calculators) sit above the bar via `--shell-bottom-inset`. Tutor
and admin shells are unchanged.
Every student hub page now opens with `PageHeader`: Practice tests (SAT
and ACT), Assignments, Review, Notes (with its Error log and Flashcards
tabs), Lessons, Study Plan and Help, alongside the dashboard, builder,
history and performance. Eyebrows name the sidebar section ("Practice ·
SAT", "Study · Notes"); the Help button and page buttons sit in
`actions`. Detail pages (an assignment, a help article, a lesson, a
review sub-page) keep their own headers.

*2026-11-15 — sidebar opens by default.* Many students never found the
icon rail's expand button, and the collapse preference lived in
`localStorage`, so one click kept them on the rail for good. The desktop
sidebar now starts expanded in every browser session; the rail appears
only after an explicit click, which is remembered in `sessionStorage`
for that tab and cleared on sign-out (the old `localStorage` key is
deleted on load). The toggle moved from beside the logo to a round
button on the sidebar's right edge at mid-height, filled navy while
collapsed. Dashboard links got their own icon (`DashboardIcon`) instead
of sharing Performance's bar chart. Applies to every role's shell.

*2026-12-27 — sidebar fits without scrolling.* The countdown and streak
tiles left the sidebar footer for the student dashboard's greeting, and
the shell's `footer` slot is gone. On desktop windows 860px tall or less
the rows tighten for every role, and again at 720px or less for staff,
whose lists are longer (`AppSidebar.module.css`).

**6.2 One design language — with a codified Bluebook exception.**
The practice-test and practice-session runners deliberately mirror the
Bluebook layout so practice builds test-day familiarity: the test
runner aims for close parity; the practice runner is a more polished,
brand-aligned echo of the same layout. This intent is currently
undocumented, which is why design audits misread the runners as legacy
residue. Codify it:
- Write a short **runner design spec** (`docs/design/runner-spec.md`):
  which Bluebook elements are parity-locked (layout regions, question
  map, timer placement, mark-for-review, option interaction), and
  which are brand-adjustable (color tokens, typography, focus states,
  micro-interactions). Future restyles and audits work from this spec.
- Unify everything *around* the runners: one accent — standardize on
  the navy/gold token system (`--color-app-primary #102a43`); retire
  legacy blue `#4f7ce0`/`#2563eb` and the hardcoded indigo; align the
  wordmark gold to the token scale.
- Apply the rounded-card + shadow language to the non-runner surfaces
  that have no parity constraint (question bank browsing, modals,
  Review/Notes) so they match the dashboard era.
- Runner polish stays token-level: brand type/colors/focus-visible
  states within the Bluebook structure, and the practice runner may
  take slightly more brand warmth than the test runner per the
  echo-vs-parity distinction.
- Fix the `--s1…--s5` token collision (`globals.css` vs
  `next-tokens.css`); begin decomposing the 8,236-line `globals.css`.
- Replace emoji icons in Help/banners with the SVG system.

**6.3 Access and comfort.** Remove `maximumScale: 1` (restore
pinch-zoom); add `:focus-visible` styles to nav/buttons/inputs; add
mobile breakpoints to the runner surfaces (practice runner, test
runner, roster each have a single media query today — they're the
most-used surfaces and the least covered).

**6.3b Instant-next in the runners** *(greenfield §4)*. P0 fixed
server latency; this fixes perceived latency: pre-render the next
question with React 19.2's `<Activity mode="hidden">` so "Next" is
instant, View Transitions between questions, `useOptimistic` on
submit/mark actions. Fits the content-protection design (question
HTML is already server-rendered; only answers/rationales are gated
behind submit).

**6.4 First-run.** Onboarding wizard (target score → short diagnostic →
first plan/practice set) replacing the read-the-help-articles model,
folded into the Phase 2 self-serve flow.

---

## Cross-cutting standards

- **Every schema change** is a timestamped migration + regenerated
  `lib/types/database.ts` (close the 42-file backlog in P0.7 first).
- **No access regressions.** Any change to the access path — `proxy.js`,
  `lib/api/auth`, `lib/subscription`, the `entitlements`/`has_plan`
  resolver, RLS on user-scoped tables, or a route/action guard — must
  confirm it does not remove access for a currently-entitled user
  *before merge*. For licensing/authorization changes, verify parity
  against the current access set (as §1.5 did: `has_plan` matched
  today's access for all 76 users, 0 mismatches) **and** run the e2e
  auth suite (`tests/e2e/api-auth.*` + `page-auth.*`) against a seeded
  environment. This is a manual pre-merge gate until the secret-gated
  `e2e-auth` CI job is active (P0.5); once active it enforces the same
  boundary automatically on every PR. New user-facing access changes
  ride behind a `feature_flags` row so the switch is reversible without
  a deploy (as the §1.5 `entitlements_gate` does).
- **New code is TypeScript**; new surfaces use Server Components +
  server actions with the shared primitives (`requireRole`,
  `actionOk/actionFail`, `paginate`). The seam modules
  (`lib/supabase/server`, `lib/api/auth`, `lib/api/paginate`,
  `lib/externalAuth`) are converted up front so types propagate into
  every consumer, and a CI ratchet fails the build if the `.js`/
  `.jsx` file count under `app/`+`lib/` grows. Scheduled
  touch-it-convert-it conversions: `lib/mastery.js` (Phase 1),
  `lib/practice/weak-queue.js` (Phase 3), `build-session-review.js` +
  `load-test-results.js` (Phase 4 lazy-body refactor),
  `nav-links.js` → typed sidebar config (Phase 6).
- **The migration baseline reset** (P0.7 / `supabase/migrations/
  README.md`) is complete only when CI **replays the full migration
  set into a throwaway database and regenerates types on every PR**
  *(greenfield rule 1)* — that check is what keeps the drift mode
  closed permanently.
- **One computation, one home**: the mastery formula (today only in
  `lib/mastery.js`) gets a shared test vector before Phase 1 ports it
  to SQL, so the two implementations can never drift silently;
  the plan generator and SRS scheduler each live in one place with
  unit tests wired into CI (enabled by P0.5).
- **Feature flags**: the `feature_flags` table was deliberately kept —
  gate Today/plans, SRS, and the sidebar behind flags for staged
  rollout to the 76-user base (tutors first, then students).
- **Instrument the complaints**: Sentry is installed; add spans on
  submit, report load, and plan generation so the P0 wins are measured,
  not asserted.

## Sequencing summary

| Phase | Duration | Can parallelize with | Status (2026-07-16) |
|---|---|---|---|
| 0 — Feel & trust | 1–2 wk | — (do first) | Done, except P0.7 baseline reset |
| 6 — Sidebar + design | 2–3 wk | Phase 1 | 6.1 shell done (flag-gated); 6.2–6.4 open |
| 1 — Knowledge model | 2–3 wk | Phase 6 | Done; `entitlements_gate` flip pending |
| 2 — Plan engine | 3–4 wk | Phase 3 content authoring | Core done incl. Today; editor/adherence/job open |
| 3 — Pedagogy loop | 3–4 wk | Phase 2 (schema up front) | Open |
| 4 — Tutor cockpit | 2–3 wk | Phase 5 | Open |
| 5 — Manager layer | 2 wk | Phase 4 | Open |

Roughly a 4–5 month arc for the full vision, with the app noticeably
faster and cleaner after week 2, and the transformative student-facing
change (Today + plans) landing around the halfway mark.
