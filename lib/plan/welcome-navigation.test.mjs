import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { deriveWizardStep, EMPTY_INTAKE, SAT_DOMAIN_CODES } from './intake.ts';

// Run the actual form actions with successful in-memory writes and capture
// navigation, including cases where every following answer is already saved.
const source = await readFile(new URL('../../app/(student)/welcome/actions.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const query = { eq: () => query, update: () => query, upsert: () => query, delete: () => query };
const ctx = { user: { id: 'student' }, supabase: { from: () => query } };
const dependencies = {
  'next/navigation': { redirect: (url) => { throw new Error(url); } },
  'next/cache': { revalidatePath() {} },
  '@/lib/api/auth': { requireUser: async () => ctx },
  '@/lib/api/response': { actionFail: (error) => ({ ok: false, error }) },
  '@/lib/plan/intake': await import('./intake.ts'),
  '@/lib/practice/sat-taxonomy': await import('../practice/sat-taxonomy.ts'),
};
const actions = {};
new Function('require', 'exports', outputText)((name) => dependencies[name], actions);

const saved = {
  goal: 1400, testDate: '2099-03-12', hasDraft: true,
  intake: {
    ...EMPTY_INTAKE, exists: true, prepLevel: 'some', weeklyHours: 5, studyDays: [1],
    selfRating: Object.fromEntries(SAT_DOMAIN_CODES.map((code) => [code, 3])),
    targets: [{ domainCode: 'H', skillCode: 'H.A.' }],
  },
};

function submit(question, fields, section = 'both') {
  const fd = new FormData();
  fd.set('question', question);
  for (const [key, value] of Object.entries(fields)) fd.set(key, value);
  const action = question === 'welcome' ? actions.startIntakeAction
    : question === 'targets' ? actions.saveTargetsAction : actions.saveAnswerAction;
  return action(section, null, fd);
}

for (const [intent, section] of [['guide_me', 'math'], ['own_targets', 'reading_writing'], ['guide_me', 'both']]) {
  test(`Change an answer advances through prefilled questions (${intent}, ${section})`, async () => {
    const data = { ...saved, intake: { ...saved.intake, intent } };
    const steps = [
      ['welcome', {}], ['target', { target: '1400' }], ['test_date', { testDate: saved.testDate }],
      ['prep', { prepLevel: 'some' }], ['intent', { intent }],
      ...(intent === 'own_targets' ? [['targets', { skill: 'H|H.A.' }]] : []),
      ['hours', { weeklyHours: '5' }], ['days', { day: '1' }], ['assess', {}],
    ];
    for (const [i, [question, fields]] of steps.slice(0, -1).entries()) {
      const next = steps[i + 1][0];
      await assert.rejects(submit(question, fields, section), (err) => {
        const url = new URL(err.message, 'https://studyworks.io');
        assert.equal(url.pathname, '/welcome');
        assert.equal(url.searchParams.get('section') ?? 'both', section);
        const override = url.searchParams.get('step');
        for (const hasDraft of [true, false]) {
          assert.equal(deriveWizardStep({ ...data, hasDraft, override }), next, question);
        }
        return true;
      });
    }
  });
}

test('invalid answers and failed writes stay on the question', async () => {
  assert.equal((await submit('target', { target: '2000' })).ok, false);
  assert.equal((await submit('targets', {})).ok, false);
  query.error = { message: 'Save failed' };
  try {
    assert.deepEqual(await submit('hours', { weeklyHours: '3' }), { ok: false, error: 'Save failed' });
  } finally {
    delete query.error;
  }
});
