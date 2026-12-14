// Tutor → group assignment report. The peer to the per-student
// AssignmentReport, but rendered for the cohort: one set of
// metrics across every enrolled student, a question map that
// flags any item where someone got it wrong, and a per-question
// detail card that shows the question (with reveal) plus a
// per-student breakdown — Correct / Incorrect / Omitted, names
// visible on hover. Useful for a tutor leading a review session
// with the whole group instead of a 1:1.
//
// dynamic = 'force-dynamic' so each navigation re-aggregates
// from the latest attempts, matching the user's expectation that
// the report "regenerates when clicked."
//
// Data shape mirrors lib/practice/build-session-review.js item
// shape (stem/options/reveal) so the same QuestionRenderer in
// 'review' mode can power the detail panel — but with no
// per-student studentAnswer; instead a `cohort` payload listing
// who answered correctly, who got it wrong, and who hasn't
// attempted at all yet.

import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { QUESTION_STATS_ROLES } from '@/lib/practice/question-stats';
import { applyWatermark } from '@/lib/content/watermark';
import { extractMcqCorrectId, formatSprCorrect } from '@/lib/practice/correct-answer';
import { belongsToAssignment } from '@/lib/practice/assignment-attempt';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { inferLayoutMode } from '@/lib/ui/question-layout';
import { loadQuestionNotesByQuestion } from '@/lib/practice/load-question-notes';
import { GroupAssignmentReport } from '@/lib/practice/GroupAssignmentReport';
import { actTestAssignmentTitle } from '@/lib/practice/act-form-names';
import { loadTechniqueCatalog, loadQuestionTechniqueIds, canTagTechniques } from '@/lib/practice/load-question-techniques';

// Mirrors the constants in build-session-review.js. The cohort
// report doesn't go through that builder (it's aggregated, not
// per-attempt), so the role gates live here too.
const MATH_DOMAIN_CODES = new Set(['H', 'P', 'Q', 'S']);
const DESMOS_CAN_SAVE_ROLES = new Set(['manager', 'admin']);
const CONCEPT_TAGS_CAN_TAG_ROLES = new Set(['manager', 'admin']);

export const dynamic = 'force-dynamic';

export default async function TutorAssignmentGroupReportPage({ params }) {
  const { id: assignmentId } = await params;
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'student' || profile.role === 'practice') {
    redirect('/dashboard');
  }
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  const [{ data: assignment }, { data: junctionRows }] = await Promise.all([
    supabase
      .from('assignments_v2')
      .select(`
        id, assignment_type, title, description, due_date, archived_at, deleted_at,
        created_at, question_ids, test_type, act_source_test
      `)
      .eq('id', assignmentId)
      .maybeSingle(),
    supabase
      .from('assignment_students_v2')
      .select(`
        student_id, completed_at, created_at,
        student:profiles!assignment_students_v2_student_id_fkey (id, first_name, last_name, email, role)
      `)
      .eq('assignment_id', assignmentId),
  ]);

  if (!assignment || assignment.deleted_at) notFound();
  const assignmentTitle = assignment.assignment_type === 'practice_test' && assignment.act_source_test
    ? actTestAssignmentTitle(assignment.act_source_test, assignment.title)
    : assignment.title ?? 'Assignment';

  // Group reports run on the per-question attempt grain. Both
  // 'questions' assignments and 'lesson_pack' assignments
  // materialize question_ids the same way, so the aggregator
  // doesn't need to branch — only this gate does.
  if (assignment.assignment_type !== 'questions'
      && assignment.assignment_type !== 'lesson_pack') {
    return (
      <EmptyReport
        title={assignmentTitle}
        backHref={`/tutor/assignments/${assignmentId}`}
        body="Group reports are only available for question-pool assignments."
      />
    );
  }

  // The cohort aggregator reads SAT content (questions_v2 + attempts).
  // ACT question sets (Phase 4B) report per student from the
  // assignment page instead.
  if (assignment.test_type === 'act') {
    return (
      <EmptyReport
        title={assignmentTitle}
        backHref={`/tutor/assignments/${assignmentId}`}
        body="Group reports cover SAT question sets today. Open a student's row on the assignment page for their ACT report."
      />
    );
  }

  const questionIds = Array.isArray(assignment.question_ids)
    ? assignment.question_ids.filter(Boolean)
    : [];
  if (questionIds.length === 0) {
    return (
      <EmptyReport
        title={assignmentTitle}
        backHref={`/tutor/assignments/${assignmentId}`}
        body="This assignment has no question pool, so there's no report to render."
      />
    );
  }

  const students = (junctionRows ?? [])
    .map((r) => ({
      id: r.student_id,
      name:
        [r.student?.first_name, r.student?.last_name].filter(Boolean).join(' ')
        || r.student?.email
        || 'Student',
      email: r.student?.email ?? null,
      role: r.student?.role ?? null,
      completedAt: r.completed_at,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (students.length === 0) {
    return (
      <EmptyReport
        title={assignmentTitle}
        backHref={`/tutor/assignments/${assignmentId}`}
        body="No students are enrolled on this assignment yet."
      />
    );
  }

  const studentIds = students.map((s) => s.id);

  // Expand to legacy v1 attempt ids so pre-cutover work counts.
  const { allIds: attemptQuestionIds, v2ByLegacy } = await expandToAttemptIds(
    supabase,
    questionIds,
  );

  // Fetch attempts and question content in parallel. Floor every
  // attempt at assignment.created_at — pre-assignment work on the
  // same questions doesn't count toward the cohort's progress on
  // this assignment, matching the per-student report and the
  // assignment detail page.
  const assignmentFloor = assignment.created_at ?? '1970-01-01T00:00:00Z';
  const [
    { data: questions },
    { data: attemptRows },
  ] = await Promise.all([
    supabase
      .from('questions_v2')
      .select(
        'id, question_type, stimulus_html, stem_html, options, stimulus_rendered, stem_rendered, options_rendered, rationale_html, rationale_rendered, correct_answer, domain_code, domain_name, skill_code, skill_name, difficulty, score_band, display_code',
      )
      .in('id', questionIds),
    studentIds.length > 0 && attemptQuestionIds.length > 0
      ? supabase
          .from('attempts')
          .select('user_id, question_id, is_correct, created_at, source, context_type, context_id')
          .in('user_id', studentIds)
          .in('question_id', attemptQuestionIds)
          .eq('context_type', 'assignment')
          .eq('context_id', assignmentId)
          .gte('created_at', assignmentFloor)
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
  ]);

  // Only consult session metadata for students with simulated answers.
  // An ordinary submission and a simulation must not share credit.
  const simulations = new Map();
  const candidates = [...new Set((attemptRows ?? [])
    .filter(row => row.source === 'test_sim').map(row => row.user_id))];
  if (candidates.length) {
    const { data: sessions, error } = await supabase.from('practice_sessions')
      .select('id, user_id, source:filter_criteria->>source')
      .eq('filter_criteria->>assignment_id', assignment.id)
      .eq('status', 'completed')
      .in('user_id', candidates)
      .order('created_at', { ascending: false });
    if (error) throw error;
    for (const session of sessions ?? []) {
      if (!simulations.has(session.user_id)) {
        simulations.set(session.user_id, session.source === 'test_sim' ? session.id : null);
      }
    }
  }

  // First in-window attempt per (student, question) wins. attempts
  // returned ascending so the first .set hit is the earliest. Both
  // sides (assignment qids and attempt qids) get normalized through
  // v2ByLegacy so v1- and v2-era ids line up on the same key.
  const firstByPair = new Map();
  for (const a of attemptRows ?? []) {
    if (!belongsToAssignment(a, assignment.id, false, simulations.get(a.user_id))) continue;
    const qKey = v2ByLegacy.get(a.question_id) ?? a.question_id;
    const key = `${a.user_id}::${qKey}`;
    if (!firstByPair.has(key)) firstByPair.set(key, a);
  }
  function v2KeyForAssignmentQid(qid) {
    return v2ByLegacy.get(qid) ?? qid;
  }

  // Per-question cohort breakdown. correct/incorrect/omitted each
  // hold { id, name } so the client can render names on hover.
  const questionContentById = new Map((questions ?? []).map((q) => [q.id, q]));

  let cohortDone = 0;
  let cohortCorrect = 0;
  // Cohort byDomain / byScoreBand. Same shape AssignmentReport
  // expects from buildSessionReview, but the unit is (student,
  // question) cells across attempters (omissions excluded so an
  // assignment that's only partially attempted doesn't show 0%
  // everywhere). With total = attempted cells and correct =
  // correct cells, SkillBreakdownCard renders "X / Y · Z%" as
  // "of the times someone attempted this skill, X correct out
  // of Y attempts" — the most useful signal for a tutor.
  const byScoreBand = new Map();   // band → { correct, total }
  const byDomain = new Map();      // domain_name → { name, code, correct, total, skills }
  const items = questionIds.map((qid, position) => {
    const qKey = v2KeyForAssignmentQid(qid);
    const q = questionContentById.get(qKey);

    const correct = [];
    const incorrect = [];
    const omitted = [];

    for (const stu of students) {
      const a = firstByPair.get(`${stu.id}::${qKey}`);
      if (!a) {
        omitted.push({ id: stu.id, name: stu.name });
        continue;
      }
      if (a.is_correct) {
        correct.push({ id: stu.id, name: stu.name });
        cohortCorrect += 1;
      } else {
        incorrect.push({ id: stu.id, name: stu.name });
      }
      cohortDone += 1;

      // Per-attempt cohort metric tallies. Only landed attempts
      // count toward total; missing question rows still count
      // toward `total` since q?.score_band/domain may be null
      // (gracefully degrade to 'Unknown' / band 0).
      const band = q?.score_band ?? 0;
      const bandEntry = byScoreBand.get(band) ?? { correct: 0, total: 0 };
      bandEntry.total += 1;
      if (a.is_correct) bandEntry.correct += 1;
      byScoreBand.set(band, bandEntry);

      const domainName = q?.domain_name ?? 'Unknown';
      let domainEntry = byDomain.get(domainName);
      if (!domainEntry) {
        domainEntry = {
          name: domainName,
          code: q?.domain_code ?? null,
          correct: 0,
          total: 0,
          skills: new Map(),
        };
        byDomain.set(domainName, domainEntry);
      }
      domainEntry.total += 1;
      if (a.is_correct) domainEntry.correct += 1;

      const skillName = q?.skill_name;
      if (skillName) {
        const skillEntry = domainEntry.skills.get(skillName) ?? { correct: 0, total: 0 };
        skillEntry.total += 1;
        if (a.is_correct) skillEntry.correct += 1;
        domainEntry.skills.set(skillName, skillEntry);
      }
    }

    // Map the cohort breakdown to the QuestionMapGrid's three
    // statuses. "anyone wrong" wins the visual — that's the user's
    // explicit ask. Otherwise green if at least one attempt
    // landed, gray when nobody has attempted.
    let status;
    if (incorrect.length > 0) {
      status = 'incorrect';
    } else if (correct.length > 0) {
      status = 'correct';
    } else {
      status = 'unanswered';
    }

    if (!q) {
      return {
        position,
        questionId: qid,
        missing: true,
        externalId: null,
        questionType: null,
        status,
        cohort: { correct, incorrect, omitted },
      };
    }

    const isSpr = q.question_type === 'spr';
    const stimulusHtml = applyWatermark(
      q.stimulus_rendered ?? q.stimulus_html,
      user.id,
    );
    const stemHtml = applyWatermark(
      q.stem_rendered ?? q.stem_html,
      user.id,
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
        content_html: applyWatermark(content, user.id),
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
      reveal: {
        correctOptionId: !isSpr ? extractMcqCorrectId(q.correct_answer) : null,
        correctAnswerDisplay: isSpr ? formatSprCorrect(q.correct_answer) : null,
        rationaleHtml: applyWatermark(
          q.rationale_rendered ?? q.rationale_html ?? '',
          user.id,
        ),
      },
      status,
      cohort: { correct, incorrect, omitted },
    };
  });

  const cohortAccuracy =
    cohortDone > 0 ? cohortCorrect / cohortDone : null;
  const completedCount = students.filter((s) => s.completedAt).length;
  // Questions where at least one student got it wrong — what the
  // tutor will most want to spend the meeting on.
  const wrongQuestionCount = items.filter((it) => it.cohort.incorrect.length > 0).length;

  // Extra per-question payloads to bring the cohort report's
  // question view up to parity with the per-student AssignmentReport:
  // concept tags (manager/admin), Desmos saved state (math), and
  // org-scoped tutor notes. Mirrors the logic in
  // build-session-review.js so the same UI props line up.
  const presentQids = items
    .filter((it) => !it.missing)
    .map((it) => it.questionId);

  const conceptTagsCanTag = CONCEPT_TAGS_CAN_TAG_ROLES.has(profile.role);
  const conceptTagsCanDelete = CONCEPT_TAGS_CAN_TAG_ROLES.has(profile.role);
  const desmosCanSave = DESMOS_CAN_SAVE_ROLES.has(profile.role);
  const mathQuestionIds = items
    .filter((it) => !it.missing && MATH_DOMAIN_CODES.has(it.taxonomy?.domain_code ?? ''))
    .map((it) => it.questionId);

  // Concept tags (manager/admin — catalog loads even for an
  // empty-or-all-missing report so the empty state stays
  // consistent; question_concept_tags.question_id is v2-keyed),
  // Desmos saved states (math), and org-scoped tutor notes are
  // independent — one concurrent batch instead of a serial tail.
  const [
    { data: conceptCatalog },
    { data: conceptLinks },
    { data: savedStates },
    notesBundle,
  ] = await Promise.all([
    conceptTagsCanTag
      ? supabase.from('concept_tags').select('id, name').order('name', { ascending: true })
      : Promise.resolve({ data: null }),
    conceptTagsCanTag && presentQids.length > 0
      ? supabase
          .from('question_concept_tags')
          .select('question_id, tag_id')
          .in('question_id', presentQids)
      : Promise.resolve({ data: [] }),
    mathQuestionIds.length > 0
      ? supabase
          .from('desmos_saved_states')
          .select('question_id, state_json')
          .in('question_id', mathQuestionIds)
          .eq('test_type', 'sat')
      : Promise.resolve({ data: [] }),
    loadQuestionNotesByQuestion({
      questionIds: presentQids,
      role: profile.role,
      userId: user.id,
    }),
  ]);

  // Technique catalog + each question's tags (same treatment as
  // build-session-review gives the per-student report).
  const techniquesCanTag = canTagTechniques(profile.role);
  const techniqueCatalog = await loadTechniqueCatalog({ role: profile.role });
  const techniquesByQid = techniquesCanTag
    ? await loadQuestionTechniqueIds({ questionIds: presentQids })
    : new Map();

  const conceptTagsCatalog = conceptTagsCanTag ? (conceptCatalog ?? []) : null;
  const conceptTagIdsByQid = new Map();
  for (const r of conceptLinks ?? []) {
    const arr = conceptTagIdsByQid.get(r.question_id) ?? [];
    if (!arr.includes(r.tag_id)) arr.push(r.tag_id);
    conceptTagIdsByQid.set(r.question_id, arr);
  }

  const desmosStateByQid = new Map();
  for (const r of savedStates ?? []) {
    desmosStateByQid.set(r.question_id, r.state_json);
  }

  // Attach the per-question extras inline so the client island gets
  // a single uniform item shape — same approach build-session-review
  // takes for the per-student report.
  for (const it of items) {
    if (it.missing) continue;
    if (conceptTagsCanTag) it.conceptTagIds = conceptTagIdsByQid.get(it.questionId) ?? [];
    if (techniquesCanTag) it.techniqueIds = techniquesByQid.get(it.questionId) ?? [];
    if (MATH_DOMAIN_CODES.has(it.taxonomy?.domain_code ?? '')) {
      it.desmosSavedState = desmosStateByQid.get(it.questionId) ?? null;
    }
    if (notesBundle.canView) {
      it.questionNotes = notesBundle.notesByQid.get(it.questionId) ?? [];
    }
  }

  return (
    <GroupAssignmentReport
      techniqueCatalog={techniqueCatalog}
      techniquesCanTag={techniquesCanTag}
      assignment={{
        id: assignment.id,
        title: assignmentTitle,
        description: assignment.description ?? null,
        dueDate: assignment.due_date ?? null,
        createdAt: assignment.created_at,
      }}
      students={students.map((s) => ({
        id: s.id,
        name: s.name,
        completedAt: s.completedAt,
      }))}
      items={items}
      metrics={{
        cohortAccuracy,
        cohortDone,
        cohortCorrect,
        totalStudents: students.length,
        completedCount,
        totalQuestions: questionIds.length,
        wrongQuestionCount,
        byScoreBand: Array.from(byScoreBand.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([scoreBand, v]) => ({ scoreBand, ...v })),
        byDomain: Array.from(byDomain.values())
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((d) => ({
            name: d.name,
            code: d.code,
            correct: d.correct,
            total: d.total,
            skills: Array.from(d.skills.entries())
              .sort((a, b) => a[0].localeCompare(b[0]))
              .map(([name, v]) => ({ name, ...v })),
          })),
      }}
      backHref={`/tutor/assignments/${assignmentId}`}
      desmosCanSave={desmosCanSave}
      conceptTagsCatalog={conceptTagsCatalog}
      conceptTagsCanTag={conceptTagsCanTag}
      conceptTagsCanDelete={conceptTagsCanDelete}
      questionNotesCanView={notesBundle.canView}
      questionNotesIsAdmin={notesBundle.isAdmin}
      currentUserId={user.id}
      canFlagBroken={['manager', 'admin'].includes(profile.role)}
      canViewStats={QUESTION_STATS_ROLES.includes(profile.role)}
    />
  );
}

// ──────────────────────────────────────────────────────────────

function EmptyReport({ title, backHref, body }) {
  return (
    <main style={{
      maxWidth: 720, margin: '2rem auto', padding: '0 1.5rem',
      fontFamily: 'var(--font-sans)',
    }}>
      <a href={backHref} style={{
        display: 'inline-block', marginBottom: '1rem',
        color: 'var(--fg3)', fontSize: 13, textDecoration: 'none',
      }}>← Back to assignment</a>
      <h1 style={{
        fontFamily: 'var(--font-serif)',
        fontSize: 'var(--app-title-1)',
        fontWeight: 700,
        color: 'var(--fg1)',
        margin: 0,
      }}>{title}</h1>
      <div style={{
        marginTop: '1.5rem',
        padding: '1.5rem',
        background: 'var(--card)',
        border: '1px dashed var(--border)',
        borderRadius: 12,
        color: 'var(--fg2)',
        fontSize: 14,
      }}>{body}</div>
    </main>
  );
}
