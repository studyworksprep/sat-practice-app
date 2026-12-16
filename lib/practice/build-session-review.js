// Shared server-side builder for the session-review page. Both
// the student review (/practice/review/[sessionId]) and the tutor
// training-mode review (/tutor/training/practice/review/[sessionId])
// render the same client island (ReviewInteractive) over the same
// view-model — only the role gate and the session-row query differ.
//
// This module owns the rest: per-position view-model with watermarked
// stems / options / rationales, the student's first attempt, reveal
// payload, and the pre-aggregated metrics + timing + assignment
// daily-map. Pages do auth + the session-row lookup themselves so
// they can apply tree-specific filters (mode pinning, role redirects)
// before handing the row to this builder.
//
// The first answer within this assignment determines its score. Later
// answers within the same assignment appear as additional attempts.
// Self-guided practice and review answers are attributed to the session ID.

import { applyWatermark } from '@/lib/content/watermark';
import { extractMcqCorrectId, formatSprCorrect } from '@/lib/practice/correct-answer';
import { loadQuestionNotesByQuestion } from '@/lib/practice/load-question-notes';
import { loadStudentNotesByQuestion } from '@/app/(student)/notes/loaders';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { inferLayoutMode } from '@/lib/ui/question-layout';
import { buildActSessionReview } from '@/lib/practice/build-act-session-review';
import { recommendLessonsForSkills } from '@/lib/lesson/recommend';
import { loadTechniqueCatalog, loadQuestionTechniqueIds, canTagTechniques } from '@/lib/practice/load-question-techniques';
import { buildDailyMap, reportDay } from './report-dates';

const MATH_DOMAIN_CODES = new Set(['H', 'P', 'Q', 'S']);
// Cap on the §3.3 "Learn it first" recommendations in the report.
const LESSON_RECS_TOP_N = 3;
// Cap on timing.slowest — the "longest questions" panel is a
// shortlist a tutor scans, not a full ranking (the timing band
// right above it already shows every question).
const SLOWEST_TOP_N = 5;
const DESMOS_CAN_SAVE_ROLES = new Set(['manager', 'admin']);
const CONCEPT_TAGS_CAN_TAG_ROLES = new Set(['manager', 'admin']);

/**
 * Build the full view-model handed to <ReviewInteractive />.
 *
 * @param {object} args
 * @param {import('@supabase/supabase-js').SupabaseClient} args.supabase
 * @param {{ id: string }} args.user - the auth'd caller (viewer).
 *   Used for visibility-scoped data like question notes and the
 *   watermark when the viewer is also the session owner.
 * @param {{ id: string }} [args.target] - the owner of the
 *   session being reviewed. For student review and tutor self-
 *   training this equals `user`; for a tutor reviewing a
 *   student's session it's the student. Defaults to `user`.
 *   Drives which user_id the attempts query filters on and
 *   whose identifier the watermark embeds.
 * @param {string} [args.role] - caller's profile.role; controls
 *   whether per-question Desmos states are loaded for the saved-state
 *   button (manager/admin → save; teacher → load only).
 * @param {{
 *   id: string,
 *   user_id: string,
 *   question_ids: string[],
 *   created_at: string,
 *   mode: string,
 *   filter_criteria: any,
 * }} args.session
 * @returns {Promise<{
 *   sessionMeta: { sessionId: string, createdAt: string, mode: string },
 *   items: any[],
 *   metrics: any,
 *   timing: any,
 *   assignment: any | null,
 * }>}
 */
export async function buildSessionReview({
  supabase,
  user,
  target = null,
  role = null,
  session,
  // For synthetic sessions reconstructed from attempts (e.g. the
  // tutor-tree per-trainee assignment report when no v2 session
  // row exists), set this to also pull pre-cutover legacy
  // attempt rows whose question_ids map to the v2 set. Defaults
  // to false so the live runner paths skip the extra round trip.
  expandLegacyIds = false,
} = {}) {
  // Per §3.4, the fork lives at the loader layer. ACT review uses a
  // sibling builder that returns the same view-model — same items[],
  // same metrics shape — so ReviewInteractive consumes either tree
  // transparently.
  if (session?.test_type === 'act') {
    return buildActSessionReview({ supabase, user, target, role, session });
  }

  const targetUser = target ?? user;
  let questionIds = Array.isArray(session.question_ids) ? session.question_ids : [];

  // assignments_v2.question_ids and practice_sessions.question_ids are
  // exclusively v2-keyed (SAT) or act_questions-keyed (ACT, handled by
  // the early-return above); no v1 translation needed.
  // expandLegacyIds was a hook for pre-cutover synthetic-session
  // callers; the helper is now a passthrough since attempts.question_id
  // is also v2-only after Stage E-4. The flag is retained for the
  // caller-signature shape; callers will get cleaned up separately.
  void expandLegacyIds;
  void expandToAttemptIds;

  // Compute the attempts time-floor. For assignment-tied sessions
  // we widen the window back to whichever is earlier of the
  // session's start time and the assignment's issue date — that
  // way a trainee who works the assignment across multiple
  // sessions (e.g. day 1 + day 2, each its own practice_sessions
  // row) gets every attempt rolled into the same report. For
  // standalone sessions we stay scoped to the session start so
  // older attempts on the same questions don't bleed in.
  const assignmentIdRaw =
    session.filter_criteria
    && typeof session.filter_criteria === 'object'
      ? session.filter_criteria.assignment_id
      : null;
  const assignmentId = typeof assignmentIdRaw === 'string' ? assignmentIdRaw : null;
  let attemptsFloor = session.created_at;
  let assignmentRow = null;
  if (assignmentId) {
    const { data } = await supabase
      .from('assignments_v2')
      .select('id, title, description, assignment_type, question_ids, due_date, created_at')
      .eq('id', assignmentId)
      .maybeSingle();
    assignmentRow = data ?? null;
    if (Array.isArray(assignmentRow?.question_ids)) questionIds = assignmentRow.question_ids;
    if (assignmentRow?.created_at && assignmentRow.created_at < attemptsFloor) {
      attemptsFloor = assignmentRow.created_at;
    }
  }

  const v2QueryIds = Array.from(new Set(questionIds));
  const attemptQuestionIds = v2QueryIds;
  let attemptsQuery = supabase.from('attempts')
    .select('question_id, is_correct, selected_option_id, response_text, created_at, time_spent_ms')
    .eq('user_id', targetUser.id)
    .in('question_id', attemptQuestionIds)
    .gte('created_at', attemptsFloor)
    .order('created_at', { ascending: true });
  // Question overlap is not assignment membership. Never borrow another
  // assignment's answers, scores, timing, or follow-up attempts.
  if (assignmentId) {
    attemptsQuery = attemptsQuery.eq('context_type', 'assignment').eq('context_id', assignmentId);
  } else if (session.mode === 'training') {
    attemptsQuery = attemptsQuery.eq('context_type', 'training').eq('context_id', session.id);
  } else if (session.mode === 'practice' || session.mode === 'review') {
    // Both ordinary practice and weak-skill drills write the session ID.
    // Repeated questions in another set must not change this report.
    attemptsQuery = attemptsQuery.in('context_type', ['practice', 'review']).eq('context_id', session.id);
  }

  // 1) All questions and all attempts in parallel. One IN query
  //    each — we need full content + rationale + correct_answer
  //    for every question because the client island switches
  //    between them without further fetches.
  const [{ data: questions }, { data: attempts }] = await Promise.all([
    supabase
      .from('questions_v2')
      .select(
        'id, question_type, stimulus_html, stem_html, options, stimulus_rendered, stem_rendered, options_rendered, rationale_html, rationale_rendered, correct_answer, domain_code, domain_name, skill_code, skill_name, difficulty, score_band, display_code',
      )
      .in('id', v2QueryIds),
    attemptsQuery,
  ]);

  const questionsById = new Map((questions ?? []).map((q) => [q.id, q]));

  // First attempt wins — that's the "initial answer" the student
  // gave during the session. Later attempts (re-runs) are collected
  // separately so the report can list 2nd/3rd/… below the primary.
  const firstAttemptByQid = new Map();
  const laterAttemptsByQid = new Map();
  for (const a of attempts ?? []) {
    const qKey = a.question_id;
    if (!firstAttemptByQid.has(qKey)) {
      firstAttemptByQid.set(qKey, a);
    } else {
      const arr = laterAttemptsByQid.get(qKey) ?? [];
      arr.push(a);
      laterAttemptsByQid.set(qKey, arr);
    }
  }

  // Mark-for-review positions live on the session row as int[]
  // (migration 20240101000037). Synthetic-session callers pass an
  // object without marked_positions; treat it as an empty set so
  // those review surfaces just don't show flags.
  const markedSet = new Set(
    Array.isArray(session.marked_positions) ? session.marked_positions : [],
  );

  const items = questionIds.map((qid, position) => {
    const q = questionsById.get(qid);
    const a = firstAttemptByQid.get(qid) ?? null;
    const marked = markedSet.has(position);

    // Question gone from the bank since the session was created —
    // render a placeholder. Rare but possible.
    if (!q) {
      return {
        position,
        questionId: qid,
        missing: true,
        status: a ? (a.is_correct ? 'correct' : 'incorrect') : 'unanswered',
        externalId: null,
        questionType: null,
        marked,
      };
    }

    const isSpr = q.question_type === 'spr';

    const stimulusHtml = applyWatermark(
      q.stimulus_rendered ?? q.stimulus_html,
      targetUser.id,
    );
    const stemHtml = applyWatermark(
      q.stem_rendered ?? q.stem_html,
      targetUser.id,
    );

    const optionsSource = Array.isArray(q.options_rendered)
      ? q.options_rendered
      : Array.isArray(q.options)
        ? q.options
        : [];
    const options = optionsSource.map((opt, idx) => {
      const label = opt.label ?? opt.id ?? String.fromCharCode(65 + idx);
      const content = opt.content_html_rendered ?? opt.content_html ?? opt.text ?? '';
      return {
        id: label,
        ordinal: idx,
        label,
        content_html: applyWatermark(content, targetUser.id),
      };
    });

    return {
      position,
      questionId: qid,
      missing: false,
      externalId: q.display_code,
      questionType: q.question_type,
      stimulusHtml,
      stemHtml,
      options,
      layout: inferLayoutMode(q.domain_code),
      taxonomy: {
        domain_code: q.domain_code,
        domain_name: q.domain_name,
        skill_code: q.skill_code ?? null,
        skill_name: q.skill_name,
        difficulty: q.difficulty,
        score_band: q.score_band,
      },
      // Student's initial answer. For MCQ, response_text carries the
      // option letter (A/B/C/D); for SPR it carries the typed string.
      studentAnswer: a
        ? {
            selectedOptionId: !isSpr ? a.response_text : null,
            responseText: isSpr ? a.response_text : null,
            isCorrect: a.is_correct,
            submittedAt: a.created_at,
            timeSpentMs: a.time_spent_ms ?? null,
          }
        : null,
      // Re-attempt history. The first attempt is always the one
      // shown as `studentAnswer`; this list carries every later
      // attempt in chronological order so the report can label
      // them 2nd, 3rd, … with timestamps.
      additionalAttempts: (laterAttemptsByQid.get(qid) ?? []).map((la) => ({
        selectedOptionId: !isSpr ? la.response_text : null,
        responseText: isSpr ? la.response_text : null,
        isCorrect: la.is_correct,
        submittedAt: la.created_at,
        timeSpentMs: la.time_spent_ms ?? null,
      })),
      // Reveal payload — only surfaced when the student clicks
      // "Reveal answer". Sent eagerly because the session is
      // complete (the attempts row exists for every submitted
      // question); hiding it is UX, not a security gate.
      reveal: {
        correctOptionId: !isSpr ? extractMcqCorrectId(q.correct_answer) : null,
        correctAnswerDisplay: isSpr ? formatSprCorrect(q.correct_answer) : null,
        rationaleHtml: applyWatermark(
          q.rationale_rendered ?? q.rationale_html,
          targetUser.id,
        ),
      },
      status: a ? (a.is_correct ? 'correct' : 'incorrect') : 'unanswered',
      marked,
    };
  });

  // Per-question Desmos saved states for math items, attached to
  // items[].desmosSavedState so the client island can render the
  // saved-state button per selected question. One IN query for all
  // math questions in the session — the calls don't fan out per
  // navigation since the report is rendered in one shot.
  const mathQuestionIds = items
    .filter((it) => !it.missing && MATH_DOMAIN_CODES.has(it.taxonomy?.domain_code ?? ''))
    .map((it) => it.questionId);

  // The decorations below (Desmos states, concept tags, tutor
  // question notes, student notes, error notes) and the assignment
  // context are mutually independent — one concurrent batch instead
  // of the serial tail of round-trips this used to be.
  const conceptTagsCanTag = CONCEPT_TAGS_CAN_TAG_ROLES.has(role);
  const conceptTagsCanDelete = CONCEPT_TAGS_CAN_TAG_ROLES.has(role);
  const presentQids = items.filter((it) => !it.missing).map((it) => it.questionId);

  // §3.3: missed-skill tally for the "Learn it first" card — how many
  // questions went wrong per skill_code, so the report can point at
  // the tagged published lesson for the worst offenders.
  const missedBySkill = new Map(); // skill_code → { skillName, missed }
  for (const it of items) {
    if (it.missing || it.status !== 'incorrect') continue;
    const code = it.taxonomy?.skill_code;
    if (!code) continue;
    const entry = missedBySkill.get(code) ?? {
      skillName: it.taxonomy?.skill_name ?? code,
      missed: 0,
    };
    entry.missed += 1;
    missedBySkill.set(code, entry);
  }

  const [
    { data: savedStates },
    { data: conceptCatalog },
    { data: conceptLinks },
    notesBundle,
    studentNotesByQid,
    { data: errorNoteRows },
    assignment,
    skillLessonRecs,
  ] = await Promise.all([
    mathQuestionIds.length > 0
      ? supabase
          .from('desmos_saved_states')
          .select('question_id, state_json')
          .in('question_id', mathQuestionIds)
          .eq('test_type', session.test_type ?? 'sat')
      : Promise.resolve({ data: [] }),
    // Concept tags — manager/admin only. question_concept_tags is
    // v2-keyed (FK to questions_v2), so the lookup is a direct IN.
    conceptTagsCanTag
      ? supabase.from('concept_tags').select('id, name').order('name', { ascending: true })
      : Promise.resolve({ data: null }),
    conceptTagsCanTag && presentQids.length > 0
      ? supabase
          .from('question_concept_tags')
          .select('question_id, tag_id')
          .in('question_id', presentQids)
      : Promise.resolve({ data: [] }),
    // Question notes — org-scoped tutor notes attached to each item.
    // Loader returns canView=false for non-tutor callers so student
    // review surfaces stay zero-cost.
    loadQuestionNotesByQuestion({
      questionIds: presentQids,
      role,
      userId: user.id,
    }),
    // Student-private rich-text notes for the review surface's
    // popover. Owner-only RLS scopes the read to the calling user;
    // the viewer is the owner on every review surface.
    loadStudentNotesByQuestion(supabase, presentQids),
    // Error notes — same trust scope as student notes (RLS pinned to
    // the caller).
    presentQids.length > 0
      ? supabase
          .from('question_error_notes')
          .select('question_id, body, updated_at')
          .eq('user_id', user.id)
          .in('question_id', presentQids)
          .eq('test_type', session.test_type ?? 'sat')
      : Promise.resolve({ data: [] }),
    buildAssignmentContext({
      supabase,
      target: targetUser,
      session,
      questionIds,
      attemptQuestionIds,
      assignmentRow,
      attemptsFloor,
    }),
    // §3.3 lesson recommendations for the missed skills. Best-effort
    // (the helper returns an empty map on error) and usually empty
    // while lesson_topics coverage is still being authored.
    missedBySkill.size > 0
      ? recommendLessonsForSkills(supabase, Array.from(missedBySkill.keys()))
      : Promise.resolve(new Map()),
  ]);

  {
    const byQid = new Map(
      (savedStates ?? []).map((r) => [r.question_id, r.state_json]),
    );
    for (const it of items) {
      if (!it.missing && MATH_DOMAIN_CODES.has(it.taxonomy?.domain_code ?? '')) {
        it.desmosSavedState = byQid.get(it.questionId) ?? null;
      }
    }
  }

  let conceptTagsCatalog = null;
  if (conceptTagsCanTag) {
    conceptTagsCatalog = conceptCatalog ?? [];
    const tagsByQid = new Map();
    for (const r of conceptLinks ?? []) {
      const arr = tagsByQid.get(r.question_id) ?? [];
      if (!arr.includes(r.tag_id)) arr.push(r.tag_id);
      tagsByQid.set(r.question_id, arr);
    }
    for (const it of items) {
      if (!it.missing) it.conceptTagIds = tagsByQid.get(it.questionId) ?? [];
    }
  }

  // Technique catalog + each question's tags, for the picker in the
  // review surfaces (foundations-and-question-patterns §8). Same
  // manager/admin bar as the concept tags, enforced again inside
  // set_question_techniques().
  const techniquesCanTag = canTagTechniques(role);
  const techniqueCatalog = await loadTechniqueCatalog({ role });
  if (techniquesCanTag) {
    const techniquesByQid = await loadQuestionTechniqueIds({
      questionIds: items.filter((it) => !it.missing).map((it) => it.questionId),
    });
    for (const it of items) {
      if (!it.missing) it.techniqueIds = techniquesByQid.get(it.questionId) ?? [];
    }
  }

  if (notesBundle.canView) {
    for (const it of items) {
      if (!it.missing) it.questionNotes = notesBundle.notesByQid.get(it.questionId) ?? [];
    }
  }

  for (const it of items) {
    if (!it.missing) {
      it.studentNote = studentNotesByQid.get(it.questionId) ?? null;
    }
  }

  {
    const byQid = new Map(
      (errorNoteRows ?? []).map((r) => [
        r.question_id,
        { body: r.body, updatedAt: r.updated_at },
      ]),
    );
    for (const it of items) {
      if (!it.missing) it.errorNote = byQid.get(it.questionId) ?? null;
    }
  }

  const metrics = buildMetrics(items);
  const timing = buildTiming(items);

  // Worst-missed skills first; capped so the card stays a nudge,
  // not a syllabus. Skills without a tagged published lesson drop
  // out silently.
  const lessonRecommendations = Array.from(missedBySkill.entries())
    .map(([skillCode, m]) => {
      const rec = skillLessonRecs.get(skillCode)?.[0];
      if (!rec) return null;
      return {
        skillCode,
        skillName: m.skillName,
        missed: m.missed,
        lessonId: rec.lessonId,
        lessonTitle: rec.title,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.missed - a.missed || a.skillName.localeCompare(b.skillName))
    .slice(0, LESSON_RECS_TOP_N);

  return {
    lessonRecommendations,
    sessionMeta: {
      sessionId: session.id,
      createdAt: session.created_at,
      mode: session.mode,
    },
    items,
    metrics,
    timing,
    assignment,
    desmosCanSave: DESMOS_CAN_SAVE_ROLES.has(role),
    conceptTagsCatalog,
    conceptTagsCanTag,
    conceptTagsCanDelete,
    techniqueCatalog,
    techniquesCanTag,
    questionNotesCanView: notesBundle.canView,
    questionNotesIsAdmin: notesBundle.isAdmin,
    currentUserId: user.id,
  };
}

// ──────────────────────────────────────────────────────────────
// Metrics. Overall + by-score-band + by-domain (with per-skill
// breakdowns inside each domain). Computed once here and handed
// to the client island in its final shape.
// ──────────────────────────────────────────────────────────────

function buildMetrics(items) {
  let total = 0;
  let attempted = 0;
  let correct = 0;
  const byScoreBand = new Map();      // band → {correct, total}
  const byDomain = new Map();         // domain_name → {correct, total, skills: Map}

  for (const it of items) {
    total += 1;
    if (it.missing) continue;
    const hasAttempt = it.studentAnswer != null;
    if (hasAttempt) {
      attempted += 1;
      if (it.studentAnswer.isCorrect) correct += 1;
    }

    const band = it.taxonomy?.score_band ?? 0;
    const bandEntry = byScoreBand.get(band) ?? { correct: 0, total: 0 };
    bandEntry.total += 1;
    if (hasAttempt && it.studentAnswer.isCorrect) bandEntry.correct += 1;
    byScoreBand.set(band, bandEntry);

    const domainName = it.taxonomy?.domain_name ?? 'Unknown';
    let domainEntry = byDomain.get(domainName);
    if (!domainEntry) {
      domainEntry = {
        name: domainName,
        code: it.taxonomy?.domain_code ?? null,
        correct: 0,
        total: 0,
        skills: new Map(),
      };
      byDomain.set(domainName, domainEntry);
    }
    domainEntry.total += 1;
    if (hasAttempt && it.studentAnswer.isCorrect) domainEntry.correct += 1;

    const skillName = it.taxonomy?.skill_name;
    if (skillName) {
      const skillEntry = domainEntry.skills.get(skillName) ?? { correct: 0, total: 0 };
      skillEntry.total += 1;
      if (hasAttempt && it.studentAnswer.isCorrect) skillEntry.correct += 1;
      domainEntry.skills.set(skillName, skillEntry);
    }
  }

  return {
    total,
    attempted,
    correct,
    accuracy: attempted > 0 ? correct / attempted : null,
    byScoreBand: Array.from(byScoreBand.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([scoreBand, v]) => ({ scoreBand, ...v })),
    byDomain: Array.from(byDomain.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({
        ...d,
        skills: Array.from(d.skills.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, v]) => ({ name, ...v })),
      })),
  };
}

// ──────────────────────────────────────────────────────────────
// Timing. Per-position time_spent_ms, plus total + median, used
// by the timing band and its tooltip, and a slowest-first list
// for the report's "longest questions" panel.
// ──────────────────────────────────────────────────────────────

function buildTiming(items) {
  const entries = items.map((it) => {
    const ms = it.studentAnswer?.timeSpentMs ?? 0;
    return {
      position: it.position,
      questionId: it.questionId,
      status: it.status,
      timeSpentMs: ms > 0 ? ms : 0,
      domainName: it.taxonomy?.domain_name ?? null,
      skillName: it.taxonomy?.skill_name ?? null,
    };
  });
  const measured = entries.filter((e) => e.timeSpentMs > 0);
  const totalMs = measured.reduce((s, e) => s + e.timeSpentMs, 0);
  const sorted = measured.map((e) => e.timeSpentMs).sort((a, b) => a - b);
  const medianMs = sorted.length
    ? sorted[Math.floor(sorted.length / 2)]
    : 0;
  // Slowest questions first, so a report can point straight at the
  // time sinks. Same idea as the practice-test report's "slowest 5"
  // tiles, but derived here — that copy lives inside
  // lib/practice-test/load-test-results.js and is keyed to
  // module/ordinal, so no session surface could reuse it. Ties
  // break on position to keep the order stable across renders.
  const slowest = measured
    .slice()
    .sort((a, b) => b.timeSpentMs - a.timeSpentMs || a.position - b.position)
    .slice(0, SLOWEST_TOP_N);
  return {
    entries,
    slowest,
    totalMs,
    medianMs,
    measuredCount: measured.length,
  };
}

// ──────────────────────────────────────────────────────────────
// Assignment context. When a session was started from an
// assignment, load the assignment row plus every attempt the
// student has on any of the assignment's question ids, so the
// report can show the assignment title + a daily practice
// heatmap. Falls back to "no assignment context" on any failure.
// ──────────────────────────────────────────────────────────────

async function buildAssignmentContext({ supabase, target, session, questionIds, attemptQuestionIds = null, assignmentRow = null, attemptsFloor = null }) {
  const assignmentId =
    session.filter_criteria
    && typeof session.filter_criteria === 'object'
    && typeof session.filter_criteria.assignment_id === 'string'
      ? session.filter_criteria.assignment_id
      : null;

  if (!assignmentId) return null;

  // The caller may have already loaded the assignment row to
  // compute the attempts time-floor; reuse it to avoid a second
  // round trip. Fall back to fetching here when not provided.
  let assignment = assignmentRow;
  if (!assignment) {
    const { data } = await supabase
      .from('assignments_v2')
      .select('id, title, description, assignment_type, question_ids, due_date, created_at')
      .eq('id', assignmentId)
      .maybeSingle();
    assignment = data ?? null;
  }
  if (!assignment) return null;

  // Use the same assignment question pool as the per-question report.
  const dailyAttemptIds = Array.isArray(attemptQuestionIds) && attemptQuestionIds.length > 0
    ? attemptQuestionIds
    : questionIds;
  // Floor matches the items[] attempts query above so the daily map
  // and the per-question grid count the same attempts. Without it,
  // a student's pre-assignment history on the same qids bled into
  // the daily chart and made the totals diverge from the question
  // map. Fall back to the assignment's own created_at when the
  // caller didn't compute a floor.
  const floor = attemptsFloor ?? assignment.created_at ?? null;
  let attemptsQuery = supabase
    .from('attempts')
    .select('question_id, created_at, is_correct, time_spent_ms')
    .eq('user_id', target.id)
    .eq('context_type', 'assignment')
    .eq('context_id', assignmentId)
    .in('question_id', dailyAttemptIds)
    .order('created_at', { ascending: true });
  if (floor) attemptsQuery = attemptsQuery.gte('created_at', floor);
  const [{ data: assignmentAttempts }, { data: membership }, { data: firstSession }] = await Promise.all([
    attemptsQuery,
    supabase.from('assignment_students_v2').select('completed_at')
      .eq('assignment_id', assignmentId).eq('student_id', target.id).maybeSingle(),
    supabase.from('practice_sessions').select('created_at, filter_criteria')
      .eq('user_id', target.id).eq('test_type', 'sat')
      .eq('filter_criteria->>assignment_id', assignmentId)
      .order('created_at', { ascending: true }).limit(1).maybeSingle(),
  ]);

  // Chart spans from the assignment's issue date through today, per
  // the description text — not from the earliest attempt. Without
  // this override the chart silently truncated to whichever day the
  // student first practiced, which hid the "didn't start until day
  // N" pattern a tutor would want to spot.
  const firstDayOverride = assignment.created_at
    ? reportDay(assignment.created_at)
    : null;
  const dailyMap = buildDailyMap(assignmentAttempts ?? [], { firstDayOverride });
  return {
    id: assignment.id,
    title: assignment.title ?? 'Assignment',
    description: assignment.description ?? null,
    dueDate: assignment.due_date ?? null,
    assignedAt: assignment.created_at ?? null,
    // A tutor-created report session is not evidence the student started.
    startedAt: firstSession?.filter_criteria?.synthetic_on_behalf === true
      ? assignmentAttempts?.[0]?.created_at ?? null
      : firstSession?.created_at ?? assignmentAttempts?.[0]?.created_at ?? null,
    completedAt: membership?.completed_at ?? null,
    totalQuestions: Array.isArray(assignment.question_ids)
      ? assignment.question_ids.length
      : questionIds.length,
    dailyMap,
  };
}
