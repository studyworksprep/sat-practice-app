#!/usr/bin/env node
// CI hygiene gate — three checks. Run: node scripts/check-code-hygiene.mjs
//
// 1. TypeScript ratchet. The TS policy says new files are .ts/.tsx and
//    existing .js/.jsx files convert opportunistically. This check makes
//    the policy self-enforcing: the count of .js/.jsx files under app/
//    and lib/ may only go DOWN. When you convert a file, lower the
//    baseline below to the new count (the error message tells you the
//    number). Adding a new .js/.jsx file fails the build — write it as
//    .ts/.tsx instead.
//
// 2. Retired-terms check. Docs and comments in this repo have a history
//    of describing machinery that no longer exists, which misleads both
//    humans and coding agents. Terms tied to retired patterns are
//    forbidden outside the allowlisted historical documents.
//
// 3. Color-literal check. Every color lives in app/styles/next-tokens.css
//    so the palette (and, later, user themes) changes in one place.
//    Component CSS and inline styles reference var(--…) tokens; a hex or
//    rgb() literal anywhere else fails the build, except in the few
//    surfaces that cannot read CSS variables (emails, the OG image, the
//    logo mark, standalone error HTML, drawing-library configs).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// ── 1. TypeScript ratchet ────────────────────────────────────────────
// Baseline last lowered 2026-08-15: app/api/webhooks/stripe/route.js →
// route.ts. The Stripe webhook handler was rewritten for the billing
// hardening work (idempotency + no silent event drops), so it converted
// as part of a substantial refactor rather than a bare rename.
const JS_FILE_BASELINE = 296; // 2026-12-11: tutor assignments toolbar → .tsx, ArchiveButton.jsx folded into ListControls.tsx.

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const codeFiles = [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'lib'))];
const jsFiles = codeFiles.filter((f) => /\.(js|jsx)$/.test(f));

let failed = false;

if (jsFiles.length > JS_FILE_BASELINE) {
  failed = true;
  console.error(
    `✗ TypeScript ratchet: ${jsFiles.length} .js/.jsx files under app/+lib/ ` +
    `(baseline ${JS_FILE_BASELINE}). New code must be .ts/.tsx — do not add ` +
    `untyped files. If you renamed/split existing .js files 1:1, update ` +
    `JS_FILE_BASELINE in scripts/check-code-hygiene.mjs with a justification.`,
  );
} else if (jsFiles.length < JS_FILE_BASELINE) {
  console.log(
    `✓ TypeScript ratchet: ${jsFiles.length} .js/.jsx files (baseline ` +
    `${JS_FILE_BASELINE}) — conversions happened; lower JS_FILE_BASELINE to ` +
    `${jsFiles.length} to lock them in.`,
  );
} else {
  console.log(`✓ TypeScript ratchet: ${jsFiles.length} .js/.jsx files (at baseline).`);
}

// ── 2. Retired-terms check ──────────────────────────────────────────
// Terms that only exist in retired architecture. Case-sensitive where
// casing matters. Historical documents that legitimately describe the
// old world are allowlisted by path prefix.
const RETIRED_TERMS = [
  'question_id_map',
  'ui_version',
  'resolveLegacyQuestionIds',
  'Question Bank', // pre-rebuild student nav tab; current tab is "Practice"
  'Smart Review', // pre-rebuild review queue; current surface is Review drills
  // The question-pattern layer, retired 2026-09-23 in favor of techniques
  // (docs/foundations-and-question-patterns.md §8): the table, its
  // per-question column, its RPC, and its picker component.
  'question_patterns',
  'pattern_id',
  'set_question_pattern',
  'QuestionPatternTag',
  // The one-way roster→exemption trigger, retired 2026-11-14 in favor of
  // explicit sponsorship on the roster link (teacher_student_assignments
  // .sponsored, migration 20261114011641).
  'exempt_student_on_teacher_assignment',
  'trg_exempt_student_on_assignment',
];

// Proper nouns for things that still exist and merely happen to contain a
// retired term. Stripped before scanning, so the bare term stays banned.
// Keep this list to exact, unambiguous phrases — it is a scalpel, not an
// allowlist. Adding a whole living doc to ALLOWLIST_PREFIXES to silence
// one proper noun would mute every other retired term in it too.
const EXEMPT_PHRASES = [
  // The production Supabase project's dashboard name. Docs have to be able
  // to say which project they mean; the pre-rebuild nav tab it collides
  // with is unrelated.
  'SAT Question Bank',
  // College Board's official product name for the source of the question
  // bank's items (docs/authenticity-sheets.md and the plan ledger cite it).
  'Educator Question Bank',
  // bluebook_submissions.planned_pattern_id names a Bluebook response
  // pattern in a scoring study — unrelated to the retired question-
  // pattern layer, and still live.
  'planned_pattern_id',
];

const ALLOWLIST_PREFIXES = [
  'docs/architecture-plan.md',
  'docs/decommission-plan.md',
  'docs/greenfield-build-plan.md',
  'docs/lesson-builder-feature-audit-2026-04-25.md',
  'docs/lesson-authoring-integration-contract-2026-04-25.md',
  'docs/history/',
  'supabase/migrations/', // migration SQL is an immutable historical record
  'scripts/check-code-hygiene.mjs', // this file names the terms
  'tests/', // specs may assert on legacy fixtures
];

const scanFiles = [
  ...codeFiles,
  ...walk(join(ROOT, 'docs')),
  ...walk(join(ROOT, 'components')),
].filter((f) => /\.(js|jsx|ts|tsx|md|mjs)$/.test(f));

const hits = [];
for (const file of scanFiles) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  if (ALLOWLIST_PREFIXES.some((p) => rel.startsWith(p))) continue;
  let text = readFileSync(file, 'utf8');
  for (const phrase of EXEMPT_PHRASES) {
    // Replace with same-length filler so reported line numbers stay honest.
    text = text.replaceAll(phrase, '.'.repeat(phrase.length));
  }
  for (const term of RETIRED_TERMS) {
    if (text.includes(term)) {
      const line = text.slice(0, text.indexOf(term)).split('\n').length;
      hits.push(`${rel}:${line} — "${term}"`);
    }
  }
}

if (hits.length > 0) {
  failed = true;
  console.error(
    `✗ Retired terms found (these describe machinery that no longer exists;\n` +
    `  fix the text or, for a genuinely historical doc, add it to the\n` +
    `  allowlist in scripts/check-code-hygiene.mjs):`,
  );
  for (const h of hits) console.error(`    ${h}`);
} else {
  console.log('✓ Retired-terms check: clean.');
}

// ── 3. Color-literal check ──────────────────────────────────────────
// Surfaces that render outside the app's stylesheet, or hand colors to a
// library that cannot resolve CSS variables. Everything else uses tokens.
const COLOR_ALLOWLIST = [
  'app/styles/next-tokens.css', // the palette itself
  'lib/email/', // email clients do not support CSS variables
  'app/opengraph-image.tsx', // rendered to PNG by Satori, no stylesheet
  'lib/ui/StudyworksWordmark.tsx', // logo: brand colors are fixed (var() fallbacks)
  'app/global-error.js', // replaces the root layout, so no stylesheet loads
  'app/auth/demo/', // standalone HTML response
  'app/(student)/notes/ExcalidrawNode.tsx', // Excalidraw appState wants a literal
  'lib/practice/PresenterMode.tsx', // Excalidraw stroke color
];

const COLOR_RE = /(^|[\s(,:])(#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|rgba?\(\s*\d)/;

function cssColorHits(text) {
  // Comments, url() payloads and var() fallbacks are not rendered colors.
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/url\([^)]*\)/g, 'url()')
    .replace(/var\((--[\w-]+)\s*,[^()]*(\([^()]*\))?[^()]*\)/g, 'var($1)');
  return stripped.split('\n').flatMap((line, i) => (COLOR_RE.test(line) ? [i + 1] : []));
}

function jsColorHits(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const m of line.matchAll(/(['"`])([^'"`\n]*?)\1/g)) {
      const body = m[2].replace(/var\((--[\w-]+)\s*,[^()]*\)/g, 'var($1)');
      if (COLOR_RE.test(body)) { out.push(i + 1); break; }
    }
  });
  return out;
}

const colorHits = [];
for (const file of [...codeFiles, ...walk(join(ROOT, 'components'))]) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  if (COLOR_ALLOWLIST.some((p) => rel.startsWith(p))) continue;
  if (/\.test\.(ts|mjs|js)$/.test(rel) || rel === 'lib/types/database.ts') continue;
  let lines;
  if (rel.endsWith('.css')) lines = cssColorHits(readFileSync(file, 'utf8'));
  else if (/\.(js|jsx|ts|tsx)$/.test(rel)) lines = jsColorHits(readFileSync(file, 'utf8'));
  else continue;
  for (const l of lines) colorHits.push(`${rel}:${l}`);
}

if (colorHits.length > 0) {
  failed = true;
  console.error(
    `✗ Color literals outside app/styles/next-tokens.css (use a var(--color-…)\n` +
    `  token; add a new token to next-tokens.css if none fits):`,
  );
  for (const h of colorHits) console.error(`    ${h}`);
} else {
  console.log('✓ Color-literal check: clean.');
}

process.exit(failed ? 1 : 0);
