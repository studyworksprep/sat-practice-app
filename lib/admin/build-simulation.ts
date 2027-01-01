import type { TypedSupabaseClient as Db } from '../supabase/server';
import type { Json } from '../types/database';
import type { Selection } from './simulation-catalog';
import { ability, actRaw, answers, checkTargetGap, prefixSize, satSection, SimulationError, type Bank, type Item, type History } from './simulate-answers.ts';
import { gradeAnswer } from '../practice-test/grading.js';
import { compositeScore as satComposite, type ScoreConversionRow } from '../practice-test/scoring.ts';
import { buildSectionPlan, compositeScore as actComposite } from '../practice/act-test-plan.ts';
import { assessActQuestions } from '../practice/act-format-detection.ts';
import { ACT_SECTIONS, isActSection, type ActSection } from '../practice/act-taxonomy.ts';
import { visibleActQuestions } from '../practice/act-visibility.ts';
import { timeline, type Plan } from './simulation-scenarios.ts';
import { simulateLesson } from './simulate-lesson.ts';

type SatTopic = { domain_code: string | null; skill_code: string | null };
type ActTopic = { section: string; subcategory_code: string | null; category: string; subcategory: string | null };
type SatQuestion = SatTopic & { id: string; question_type: string; options: Json; correct_answer: Json; difficulty: number | null };
type ActQuestion = ActTopic & { id: string; difficulty: number | null; act_answer_options: { id: string; is_correct: boolean | null }[] };
type Targets = Record<string, number>;
type Predict = ReturnType<typeof ability>;
const satFields = 'id,domain_code,skill_code,difficulty,question_type,options,correct_answer';
const actFields = 'id,section,category,subcategory,subcategory_code,difficulty,source_ordinal,act_answer_options(id,is_correct)';

function topic(q: SatTopic | ActTopic) {
  if ('section' in q) return { section: q.section, skill: q.subcategory_code || q.subcategory || q.category };
  return { section: ['H','P','Q','S'].includes(q.domain_code ?? '') ? 'math' : 'rw',
    skill: q.skill_code || q.domain_code || 'other' };
}

function item(q: SatQuestion | ActQuestion): Item {
  const base = { id: q.id, ...topic(q) };
  if ('section' in q) {
    return { ...base, difficulty: ((q.difficulty ?? 3) - 3) / 2,
      choices: q.act_answer_options.map(o => ({ value: o.id, correct: o.is_correct === true })) };
  }
  const options = Array.isArray(q.options) ? q.options : [];
  const labels = options.flatMap(o => o && typeof o === 'object' && 'label' in o && typeof o.label === 'string' ? [o.label] : []);
  return { ...base, difficulty: (q.difficulty ?? 2) - 2,
    numeric: q.question_type === 'spr' ? q.correct_answer : undefined,
    choices: labels.map(value => ({ value, correct: gradeAnswer(q, { optionId: value }) })) };
}

async function history(db: Db, student: string, bank: Bank): Promise<History[]> {
  const { data: recent, error } = await db.from(bank === 'sat' ? 'attempts' : 'act_attempts')
    .select('question_id,is_correct').eq('user_id', student).order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  const topics = new Map<string, ReturnType<typeof topic>>();
  const ids = [...new Set(recent.map(r => r.question_id))];
  for (let i = 0; i < ids.length; i += 80) {
    const batch = ids.slice(i, i + 80);
    const result = bank === 'sat'
      ? await db.from('questions_v2').select('id,domain_code,skill_code').in('id', batch)
      : await db.from('act_questions').select('id,section,category,subcategory,subcategory_code').in('id', batch);
    if (result.error) throw result.error;
    for (const q of result.data) topics.set(q.id, topic(q));
  }
  return recent.flatMap(r => {
    const found = topics.get(r.question_id);
    return found ? [{ ...found, correct: r.is_correct }] : [];
  });
}

async function questionSet(db: Db, choice: Selection, predict: Predict, options: Plan) {
  const { data, error } = await db.from('assignments_v2').select('question_ids').eq('id', choice.assignment!).single();
  if (error) throw error;
  const ids = data.question_ids ?? [];
  const pool = new Map<string, Item>();
  for (let i = 0; i < ids.length; i += 80) {
    const batch = ids.slice(i, i + 80);
    const result = choice.bank === 'sat'
      ? await db.from('questions_v2').select(satFields).in('id', batch).is('deleted_at', null).eq('is_broken', false)
      : await visibleActQuestions(db.from('act_questions').select(actFields)).in('id', batch);
    if (result.error) throw result.error;
    for (const q of result.data) pool.set(q.id, item(q));
  }
  if (pool.size !== ids.length || !ids.length) throw new SimulationError('The set contains missing, duplicate or retired questions.');
  const selected = ids.slice(0, prefixSize(ids.length, options.progress));
  return (targets: Targets) => {
    const quota = targets.accuracy == null ? undefined : Math.round(selected.length * targets.accuracy / 100);
    const rows = answers(selected.map(id => pool.get(id)!), predict, quota, Math.random, undefined, options.profile);
    const message = rows.filter(r => r.correct).length + ' of ' + rows.length + ' correct';
    return { parts: [{ rows }], message: options.mode === 'partial'
      ? selected.length + ' of ' + ids.length + ' answered · ' + message : message };
  };
}

async function satTest(db: Db, choice: Selection, predict: Predict, options: Plan) {
  const [test, modules, scale] = await Promise.all([
    db.from('practice_tests_v2').select('rw_route_threshold,math_route_threshold').eq('id', choice.form)
      .eq('is_published', true).is('deleted_at', null).single(),
    db.from('practice_test_modules_v2').select(`id,subject_code,module_number,route_code,time_limit_seconds,
      items:practice_test_module_items_v2(id,ordinal,question:questions_v2(${satFields},is_broken,deleted_at))`)
      .eq('practice_test_id', choice.form).order('route_code'),
    db.from('score_conversion').select('section,module1_correct,module2_correct,scaled_score').eq('test_id', choice.form),
  ]);
  if (test.error || modules.error || scale.error) throw new SimulationError('Could not load this SAT form and score table.');
  const available = modules.data.filter(m => choice.sections.includes(m.subject_code.toLowerCase())).map(m => ({
    ...m, items: m.items.sort((a, b) => a.ordinal - b.ordinal).map(i => {
      if (!i.question || i.question.is_broken || i.question.deleted_at) throw new SimulationError('This SAT form needs a question repair.');
      return { ...item(i.question), itemId: i.id };
    }),
  }));
  return (targets: Targets) => {
    if (options.mode === 'partial') {
      const first = available.find(m => m.subject_code.toLowerCase() === choice.sections[0]
        && m.module_number === 1 && m.route_code === 'std');
      if (!first) throw new SimulationError('The first SAT module is missing.');
      const items = first.items.slice(0, prefixSize(first.items.length, options.progress));
      const rows = answers(items, predict, undefined, Math.random, first.time_limit_seconds * 950, options.profile);
      return { parts: [{ module: first.id, rows }], message: 'Paused after ' + rows.length + ' questions in module 1' };
    }
    const scores: Targets = {};
    const parts = choice.sections.flatMap(key => {
      const subject = key === 'rw' ? 'RW' : 'MATH';
      const threshold = key === 'rw' ? test.data.rw_route_threshold : test.data.math_route_threshold;
      const result = satSection(available, subject, threshold, scale.data as ScoreConversionRow[], targets[key]);
      scores[key] = result.score;
      return result.parts.map(({ module, hits }) => ({
        module: module.id, rows: answers(module.items, predict, hits, Math.random, module.time_limit_seconds * 1000, options.profile),
      }));
    });
    checkTargetGap('sat', targets, scores);
    return scoreSummary(parts, scores, satComposite({ rwScaled: scores.rw ?? null, mathScaled: scores.math ?? null }));
  };
}

async function actTest(db: Db, choice: Selection, predict: Predict, options: Plan) {
  const [questions, scale] = await Promise.all([
    visibleActQuestions(db.from('act_questions').select(actFields)).eq('source_test', choice.form).order('source_ordinal'),
    db.from('act_score_conversion').select('section,raw_score,scaled_score').eq('source_test', choice.form),
  ]);
  if (questions.error || scale.error) throw new SimulationError('Could not load this ACT form and score table.');
  const { format, reviewReason } = assessActQuestions(questions.data, { sourceTest: choice.form, format: choice.format });
  if (!format || reviewReason) throw new SimulationError('This ACT form needs import review before it can be scored.');
  const bank = new Map(questions.data.map(q => [q.id, item(q)]));
  const questionsBySection = Object.fromEntries(ACT_SECTIONS.map(s =>
    [s, questions.data.filter(q => q.section === s).map(q => q.id)]));
  const selectedSections = choice.sections.filter(isActSection).filter(s =>
    !(s === 'science' && format === 'enhanced' && !questionsBySection.science.length && choice.sections.length === 4));
  const plan = buildSectionPlan({ sourceTest: choice.form, format, multiplier: 1, questionsBySection, selectedSections });
  return (targets: Targets) => {
    if (options.mode === 'partial') {
      const first = plan[0];
      if (!first) throw new SimulationError('The first ACT section is missing.');
      const items = first.question_ids.slice(0, prefixSize(first.question_ids.length, options.progress));
      const rows = answers(items.map(id => bank.get(id)!), predict, undefined, Math.random, first.time_limit_ms * 0.95, options.profile);
      return { parts: [{ plan: first, rows }], pending: plan.slice(1), format,
        message: 'Paused after ' + rows.length + ' questions in ' + first.section };
    }
    const scores: Partial<Record<ActSection, number>> = {};
    const parts = plan.map(section => {
      const key = section.section;
      const raw = actRaw(scale.data.filter(r => r.section === key), section.question_ids.length, targets[key]);
      scores[key] = raw.scaled_score;
      const rows = answers(section.question_ids.map(id => bank.get(id)!), predict, raw.raw_score, Math.random, section.time_limit_ms, options.profile);
      return { plan: section, rows };
    });
    checkTargetGap('act', targets, scores);
    return { ...scoreSummary(parts, scores, actComposite(format, scores)), format };
  };
}

function scoreSummary<T>(parts: T[], scores: Targets, composite: number | null) {
  const summary = Object.entries(scores).map(([key, score]) =>
    (key === 'rw' ? 'R&W' : key[0].toUpperCase() + key.slice(1)) + ' ' + score);
  if (composite != null) summary.unshift('Total ' + composite);
  return { parts, scores, composite, message: summary.join(' · ') };
}

const single: Plan = { mode: 'complete', profile: 'recent', count: 1, weeks: 0, gain: 0, progress: 100 };

// Load the history, form, keys and scale once. Each entry draws its own responses.
export async function buildScenario(db: Db, student: string, choice: Selection, end: Targets, options: Plan) {
  const base = { form: choice.form, kind: choice.kind, bank: choice.bank, assignment: choice.assignment,
    revision: choice.revision, sections: choice.sections, scenario: options.mode, profile: options.profile,
    label: choice.label };
  if (options.mode === 'overdue') return [{ ...base, message: 'Created an overdue copy for this student only.' }];
  const recent = await history(db, student, choice.bank);
  const predict = ability(recent, options.mode === 'series' ? undefined : end.accuracy, options.profile);
  if (choice.kind === 'lesson') {
    return [{ ...base, ...await simulateLesson(db, choice.form, predict, end.accuracy, options.progress) }];
  }
  const generate = choice.kind === 'sat' ? await satTest(db, choice, predict, options)
    : choice.kind === 'act' ? await actTest(db, choice, predict, options)
    : await questionSet(db, choice, predict, options);
  return timeline(options, end, choice).map(({ daysAgo, targets }) => ({ ...base, ...generate(targets), daysAgo }));
}

export async function buildSimulation(db: Db, student: string, choice: Selection, targets: Targets) {
  return (await buildScenario(db, student, choice, targets, single))[0];
}
