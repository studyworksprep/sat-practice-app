# Documentation index

Every document declares its status in a banner under its title:

- **Living** — kept true against the code; carries a last-verified
  date. If you change behavior it describes, update it in the same PR.
- **Historical** — a record of a moment (a plan, an audit, a deploy);
  accurate for its date, not maintained. Never cite one for current
  behavior.
- **Generated** — produced by a script; never hand-edit.

`scripts/check-code-hygiene.mjs` (CI) rejects retired terminology
outside allowlisted historical docs, and CI regenerates the
authorization matrix to prove it's fresh.

## Living

| Document | What it is |
|---|---|
| [Engineering standard](../AGENTS.md) | Shared instructions for changes, testing, review and release |
| [Preview workflow](preview-workflow.md) | Local setup, browser checks, deployments and release approval |
| [Engineering reviews](engineering-reviews.md) | Evidence, priorities and acceptance criteria by area |
| [Development data seeding](dev-data-seeding.md) | Synthetic development setup and project boundaries |
| `upgrade-plan-2026-07.md` | **The active roadmap** — verified against code + production |
| `study-plan-editor.md` | Modular tutor plans, preserved edits, and balanced lesson/practice/mixed-review scheduling |
| `student-onboarding-and-plan-redesign-2026-09.md` | Self-serve onboarding redesign — branching intake, evidence branch (domain entry / Bluebook upload), phase-composer generator, student plan hub; settled 2026-09-14 with a delivery ledger |
| `bluebook-contributions-plan-2026-08.md` | Bluebook contributions build plan — settled design + phase ledger |
| `reading-coach-implementation-plan.md` | Reading Coach product, data, AI-evaluation, QA, and phased delivery plan |
| `bluebook-contributor-guide.md` | How to send Bluebook results — written for contributors, not engineers |
| `foundations-and-question-patterns.md` | Curriculum model for section-wide foundation lessons, techniques (how questions are solved, cutting across skills — replaced question patterns 2026-09-23), and unit syllabi (adopted design + owner/instructor workstream) |
| `lesson-improvement-plan-2026-08.md` | Phased plan for acting on the 2026-08-18 lesson review — AI-authored steps vs tutor-team tasks per phase, with a status ledger |
| `lesson-transfer-checks-proposal-2026-08.md` | Per-lesson transfer/retrieval check designations (plan step 1.7) — confirmed 2026-08-22 and applied by the 1.5 pass; keep in step with `scripts/apply-one-shot-checks.mjs` |
| `lesson-lint-punch-list-2026-08.md` | Item-quality lint findings per lesson (plan step 2.2) — the Phase 2 work queue; Status column hand-maintained |
| `trap-catalog.md` | What students actually do wrong, per skill (plan step 2.6) — seeded from the corpus, candidate until tutors confirm; source for 2.3 distractor/hint drafting |
| `authenticity-sheets.md` | Per-skill DSAT format profiles (plan step 2.7) — derived from the question bank with PT9–11 as the currency anchor; pending tutor verification; input to 2.4 authentic items |
| `lesson-intro-video-briefs-2026-08.md` | One 60–90 s intro-video brief per lesson (plan step 3.6) — the move, the payoff, one caution; the recording queue for the tutor team |
| `lesson-voice-rewrites-2026-09.md` | Per-lesson voice rewrites (plan step 6.2) — a handle for the move, opener, closer, and retrieval stem, was vs. proposed; **approved and applied 2026-09-03**, frozen as the record of what was replaced |
| `runbook.md` | Operational runbook (incidents, deploys, hotfix migrations, e2e) |
| `database.md` | Schema operations + safe service-role usage |
| `sat-import-comparison.md` | Reviewed bulk imports, guarded replacements, searchable supplemental access, and local testing |
| `billing.md` | Subscription enforcement, the Stripe webhook contract, reconciliation |
| [Studyworks AI lesson authoring instructions](lesson-json-authoring-guide.md) | Single standard for AI writing and revision, voice reference selection, lesson design, Desmos, import formats and verification |
| `design/runner-spec.md` | Runner design contract — the codified Bluebook exception (parity-locked vs brand-adjustable) |
| `lesson-template-specs/` | Lesson template specifications |
| `../supabase/migrations/README.md` | Migration-directory state — **read before any `supabase db` command** |
| `../SUBSCRIPTION_PLAN.md` | Billing model as shipped |
| `../CLAUDE.md` | Operating state + rules for new work (agents load this) |
| `../README.md` | Repo orientation |

## Generated

| Document | Generator |
|---|---|
| `authorization-matrix.md` | `scripts/generate-auth-matrix.mjs` (CI-verified freshness) |

## Historical

| Document | Record of |
|---|---|
| `performance-audit-2026-10-29.md` | Student/tutor production-build measurements, shared script and loader fixes, database hotspots, and remaining validation limits |
| `technique-tagging-2026-10-10.md` | Twenty reviewed questions added to each of five techniques without explicit tags; 100 production tags, individual solution paths, and preservation checks |
| `technique-bank-review-2026-10-10.md` | Complete active-bank technique review; 3,415 production tags, verified coverage, preserved existing records, and 364 unmatched questions for follow-up |
| `sat-mobile-emphasis-repairs-2026-10-10.md` | Verified containment for 44 SAT mobile overflow cases and seven live official-emphasis repairs; preserved math, answers, and student history |
| `sat-graph-clipping-repairs-2026-10-10.md` | Verified production clipping repairs for 117 SAT questions; source restoration, preserved results, and preventive rendering/sanitization code |
| `dc-question-normalization-rest-2026-10-09.md` | Remaining 451 DC Math questions normalized in production; complete 459-question cohort, reviewed formula transcriptions, mobile table containment, and verified preservation |
| `dc-question-normalization-2026-10-08.md` | First eight DC Math questions normalized in production; shared HTML conventions, reviewed formula conversions, and verified content/history preservation |
| `dc-question-bank-audit-2026-10-08.md` | Official-source audit of 459 five/six-digit DC Math questions; formatting causes, confirmed content defects, and eight reviewed repair examples |
| `broken-question-repair-plan-2026-10-07.md` | Completed repair of the initial M-00254 question, 46 Broken questions and seven additional questions, including presentation follow-ups |
| `rw-import-audit-2026-10-07.md` | Audit of 175 September Reading and Writing imports; all 131 identified repairs completed and verified October 8 |
| `architecture-plan.md` | The v1→v2 rebuild design (shipped) |
| `decommission-plan.md` | Legacy-tree decommission tracker (complete) |
| `greenfield-build-plan.md` | Restart-from-scratch exploration; adopted ideas tracked in the upgrade plan |
| `lesson-bank-revision-review-2026-11.md` | Coverage, archives, content corrections, and verification for the 43 remaining lesson-bank revisions |
| `lesson-bank-tool-focus-review-2026-11.md` | Review of the remaining 44 lessons for complete questions, general variation introductions, and tool-focused instruction; 39 revised specifications and archives |
| `lesson-suite-review-2026-08-18.md` | Instructional-quality review of the 30 lesson specs (best-practice scorecard, system recommendations, per-lesson ratings, verified fix list) |
| `bracket-pivot-draft-preserved-2026-08.md` | Snapshot of the in-app Bracket the Pivot draft replaced at the 2026-08-25 re-import — Phase 6 voice material |
| `lesson-builder-feature-audit-2026-04-25.md` | Lesson-builder audit — **contains a known error** (see banner) |
| `lesson-authoring-integration-contract-2026-04-25.md` | Lessonworks integration contract |
| `history/authorization-matrix-2026-05-04.md` | Hand-written auth matrix (superseded by the generated one) |
| `history/2026-05-phase2-step9-deploy.md` | Parallel-build-period deploy record |
| `../SCALING_ANALYSIS.md` | Point-in-time scaling analysis (annotated 2026-07-12) |
| `upgrades/` | Framework upgrade guides (Next 15/16, React 19) |
