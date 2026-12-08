import type { TypedSupabaseClient } from '../supabase/server';
import { reviewQuestions } from '../lesson/check-review.mjs';
import { applyCheckAttempt } from '../lesson/runtime-progress.mjs';
import { numericCheckCorrectAnswer } from '../lesson/numeric-check.mjs';
import { ability, numericResponse, prefixSize, selectHits, SimulationError } from './simulate-answers.ts';

type Content = {
  allow_retry?: boolean;
  progression?: { require_success?: boolean };
  validation?: { expected?: string[] };
};

export async function simulateLesson(db: TypedSupabaseClient, lesson: string, predict: ReturnType<typeof ability>, accuracy?: number, progress = 100) {
  const [blocks, topics] = await Promise.all([
    db.from('lesson_blocks').select('id,block_type,content').eq('lesson_id', lesson).order('sort_order'),
    db.from('lesson_topics').select('section,skill_code').eq('lesson_id', lesson),
  ]);
  if (blocks.error || topics.error || !blocks.data.length) throw new SimulationError('Unable to load the lesson.');
  const done = blocks.data.slice(0, prefixSize(blocks.data.length, progress));
  const questions = reviewQuestions(blocks.data);
  for (const block of blocks.data.slice(done.length)) questions.delete(block.id);
  const checks: Record<string, unknown> = {};
  const probabilities = Array.from(questions.keys(), (_, index) => {
    const tag = topics.data.length ? topics.data[index % topics.data.length] : null;
    const difficulty = questions.size > 1 ? index / (questions.size - 1) - 0.5 : 0;
    return predict({ section: tag?.section?.toLowerCase().includes('math') ? 'math' : 'rw',
      skill: tag?.skill_code || 'lesson', difficulty }, index, questions.size);
  });
  const hits = selectHits(probabilities, accuracy == null ? undefined : Math.round(questions.size * accuracy / 100));
  let index = 0;
  for (const block of blocks.data) {
    const question = questions.get(block.id);
    if (!question) continue;
    const c = block.content as Content;
    const right = hits.has(index);
    const graph = question.kind === 'desmos';
    const retry = !right && (graph ? c.progression?.require_success : c.allow_retry);
    const time = Date.now() - (questions.size - index++) * 60000;
    const submission = (hit: boolean, at: number) => {
      let selected: string | number | null = null;
      if (question.kind === 'choice') {
        const key = question.correctIndex;
        if (key == null || !question.choices[key] || question.choices.length < 2) {
          throw new SimulationError('A lesson question has an incomplete key.');
        }
        selected = hit ? key : (key + 1 + Math.floor(Math.random() * (question.choices.length - 1))) % question.choices.length;
      } else if (question.kind === 'numeric') {
        selected = numericResponse(numericCheckCorrectAnswer(c), hit);
      }
      // State-based graph activities have no single canonical expression.
      const expected = c.validation?.expected?.[0];
      return { correct: hit, at: new Date(at).toISOString(), selected, question,
        id: crypto.randomUUID(), version: 'simulation-' + block.id,
        ...(graph ? { type: 'desmos_interactive', expressions: expected ? [hit ? expected : '(' + expected + ')+1'] : [] } : {}) };
    };
    const first = applyCheckAttempt(null, submission(right, time));
    checks[block.id] = retry ? applyCheckAttempt(first, submission(true, time + 30000)) : first;
  }
  return { blocks: blocks.data.map(b => b.id), completed: done.map(b => b.id), checks,
    message: progress < 100 ? done.length + ' of ' + blocks.data.length + ' steps completed' : questions.size ? hits.size + ' of ' + questions.size + ' checks correct on the first try' : 'Lesson completed' };
}
