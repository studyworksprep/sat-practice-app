---
name: create-sat-lesson
description: Create importable, instructionally sound SAT lesson JSON for sat-practice-app from a user-supplied topic and rundown. Use when asked to create, author, draft, add, or revise an SAT lesson or lesson-template spec in this repository, especially when the result must follow the Studyworks AI lesson authoring instructions and pass the repository validators. Do not use for ordinary application work unrelated to lesson content.
---

# Create SAT Lesson

Turn the user's topic and rundown into a finished lesson-template JSON file in `sat-practice-app`. Preserve the user's requested scope while applying the repository's current authoring and validation rules.

## Workflow

### 1. Establish and update the repository

1. Work from the `sat-practice-app` repository root. If the current directory is elsewhere, locate the repository before continuing.
2. Treat the repository's remote default branch, currently `main`, as the required baseline unless the user explicitly requests another branch. A fully pulled feature branch is not an updated default-branch checkout.
3. In a local Git checkout, inspect the current branch, upstream, commit, and working-tree status before syncing.
4. Fetch `origin/main`, then confirm the fetched commit against the remote repository when a GitHub connector or other remote source is available.
5. Protect existing work:
   - If the tree is clean, switch to `main` and fast-forward it to `origin/main` before selecting the working baseline.
   - If the tree is dirty, do not switch, pull, stash, reset, clean, or overwrite changes. Prefer an existing clean `main` checkout or a separate clean worktree at `origin/main`; otherwise stop and report the blocker.
   - If `main` has diverged or cannot be fast-forwarded, stop and report the mismatch instead of authoring from a stale branch.
6. Verify that local `HEAD` equals the fetched `origin/main` commit. Keep any explicitly requested draft or guide edits intact.
7. In a remote or connector-backed context, read from the current remote default branch and verify that the lesson-spec directory is from that branch.

### 2. Use one authoring standard

Read `docs/lesson-json-authoring-guide.md` in full. It is the single AI authoring standard for new lessons, revisions and reviews. Use its section on selecting voice references. Prefer verified recent publications that match the assignment and use the built-in examples when no suitable lessons are accessible. Respect the author’s own wording in a revision. Do not choose random templates for tone.

Read `docs/README.md` for repository context and `docs/foundations-and-question-patterns.md` when deciding curriculum placement. Historical reviews can explain prior decisions. The current importer and validator govern technical support.

### 3. Produce and verify the requested result

1. Apply the guide’s scope, writing, format and revision rules to the requested destination. For a spec, use a descriptive kebab-case filename under `docs/lesson-template-specs/` unless the user supplies a destination.
2. Run both commands in the guide’s verification section for every complete spec. Resolve compiler and validation errors, inspect lint warnings and test affected interactions. Keep the diff scoped to the requested work.
3. Follow the output contract. Where a report is allowed, identify the source and selected voice examples or fallback, what changed, what you tested and any unresolved checks. Keep reviewer notes outside student content and JSON-only outputs.
