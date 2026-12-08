import type { TypedSupabaseClient } from '../supabase/server';
import { actFormName } from '../practice/act-form-names.ts';
import { actAssignmentScopeLabel, parseActAssignmentScope } from '../practice/act-assignment-scope.ts';
import { ACT_SECTIONS } from '../practice/act-taxonomy.ts';
import { isActFormat } from '../practice/act-test-plan.ts';
import { SimulationError, type Bank } from './simulate-answers.ts';

import { profiles, scenariosFor, gainOptions, type Plan, type Profile } from './simulation-scenarios.ts';

export type Selection = {
  count?: number;
  key: string;
  label: string;
  kind: 'set' | 'lesson' | 'sat' | 'act';
  bank: Bank;
  form: string;
  sections: string[];
  assignment?: string;
  revision?: string | null;
  format?: 'classic' | 'enhanced';
};

export function assignmentSections(bank: Bank, value: unknown) {
  if (bank === 'sat') {
    if (value == null || value === 'both') return ['rw', 'math'];
    return value === 'math' || value === 'rw' ? [value] : [];
  }
  const scope = parseActAssignmentScope(value);
  if (!scope) return [];
  return scope === 'all' ? [...ACT_SECTIONS] : Array.isArray(scope) ? scope : [scope];
}

export function readTargets(selection: Selection, form: FormData) {
  const targets: Record<string, number> = {};
  if (selection.kind === 'set' || selection.kind === 'lesson') {
    if (form.get('accuracy') === 'auto') return targets;
    const value = String(form.get('accuracy') ?? '');
    if (!/^\d{1,3}$/.test(value) || +value > 100) throw new SimulationError('Choose an accuracy from 0 to 100%.');
    targets.accuracy = +value;
    return targets;
  }
  for (const key of selection.sections) {
    const value = String(form.get(key) ?? '');
    const valid = selection.bank === 'sat' ? +value >= 200 && +value <= 800 && +value % 10 === 0
      : +value >= 1 && +value <= 36;
    if (!/^\d{1,3}$/.test(value) || !valid) throw new SimulationError('Choose a valid target for each section.');
    targets[key] = +value;
  }
  return targets;
}

// Re-read this list on submission. The browser chooses only an opaque key,
// never the bank, linked student, answer set, test scope or scoring data.
export async function simulationCatalog(db: TypedSupabaseClient, student: string) {
  const [enrolled, sat, act] = await Promise.all([
    db.from('assignment_students_v2').select(`
      assignment:assignments_v2!inner(id,title,assignment_type,question_ids,lesson_id,
        lesson:lessons(title),test_type,practice_test_id,act_source_test,filter_criteria,updated_at)`)
      .eq('student_id', student).is('completed_at', null).is('reviewed_at', null)
      .is('assignment.deleted_at', null).is('assignment.archived_at', null).order('created_at', { ascending: false }),
    db.from('practice_tests_v2').select('id,name').eq('is_published', true).is('deleted_at', null).order('name'),
    db.from('act_forms').select('source_test,display_name,format').order('source_test', { ascending: false }),
  ]);
  if (enrolled.error || sat.error || act.error) throw new SimulationError('Could not load available work. Please retry.');
  const tests: Selection[] = [
    ...sat.data.map(t => ({ key: 'sat:' + t.id, label: t.name, kind: 'sat' as const, bank: 'sat' as const,
      form: t.id, sections: ['rw', 'math'] })),
    ...act.data.flatMap(t => isActFormat(t.format) ? [{ key: 'act:' + t.source_test,
      label: actFormName(t.source_test, t.display_name), kind: 'act' as const, bank: 'act' as const,
      form: t.source_test, sections: [...ACT_SECTIONS], format: t.format }] : []),
  ];
  const choices: Selection[] = [];
  for (const { assignment: a } of enrolled.data) {
    const bank = a.test_type === 'act' ? 'act' : 'sat';
    const base = { key: 'assignment:' + a.id, assignment: a.id, revision: a.updated_at, bank } as const;
    if (a.assignment_type === 'practice_test') {
      const test = tests.find(t => t.bank === bank && t.form === (bank === 'sat' ? a.practice_test_id : a.act_source_test));
      const scope = (a.filter_criteria as { sections?: unknown } | null)?.sections;
      const sections = assignmentSections(bank, scope);
      if (!test || !sections.length) continue;
      const detail = bank === 'act' ? actAssignmentScopeLabel(scope)
        : sections.length === 2 ? 'Whole test' : scope === 'math' ? 'Math only' : 'Reading and Writing only';
      const title = a.title && a.title !== test.label ? a.title + ' · ' + test.label : test.label;
      choices.push({ ...test, ...base, label: title + ' · ' + detail, sections });
    } else {
      const lesson = a.assignment_type === 'lesson';
      const count = a.question_ids?.length ?? 0;
      if (!lesson && !count) continue;
      const label = a.title || a.lesson?.title || (lesson ? 'Lesson' : 'Question set');
      choices.push({ ...base, count: lesson ? undefined : count, kind: lesson ? 'lesson' : 'set', form: a.lesson_id ?? '', sections: [],
        label: label + (lesson ? ' · Lesson' : ' · ' + bank.toUpperCase() + ' · ' + count + ' questions') });
    }
  }
  return [...choices, ...tests];
}

export function readScenario(c: Selection, fd: FormData): Plan {
  const mode = scenariosFor(c).find(m => m.value === (fd.get('scenario') ?? 'complete'))?.value;
  const profile = String(fd.get('profile') ?? 'recent');
  if (!mode || !Object.hasOwn(profiles, profile)) throw new SimulationError('Choose a valid scenario and preset.');
  function option(key: string, options: number[]) {
    const value = options.find(n => String(n) === fd.get(key));
    if (value == null) throw new SimulationError('Choose valid simulation settings.');
    return value;
  }
  return { mode, profile: profile as Profile,
    progress: mode === 'partial' ? option('progress', [25, 50, 75]) : 100,
    count: mode === 'series' ? option('count', [2, 3, 4, 5, 6]) : 1,
    weeks: mode === 'series' ? option('weeks', [4, 8, 12, 16, 24]) : 0,
    gain: mode === 'series' ? option('gain', gainOptions(c)) : 0 };
}
