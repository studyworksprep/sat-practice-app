import { actDisplayCode } from '../content/act-display-code.ts';
import { ACT_SECTIONS, sectionLabel } from '../practice/act-taxonomy.ts';

export type ActReportQuestion = {
  id: string;
  display_code?: string | null;
  external_id?: string | null;
  section: string;
  category?: string | null;
  subcategory?: string | null;
  /** 1 (easiest) – 5 (hardest); null when the import carried none. */
  difficulty?: number | null;
  /** ACT tags Math items that model a real situation; reported as an
   *  extra category that overlaps the others. */
  is_modeling?: boolean | null;
};
// ACT used to have only timestamp attribution. Generated runs can overlap
// the same time window, so use the simulation's session ID on all reports.
export function belongsToActSession(source: string | undefined, session: string | null, simulated = false) {
  return simulated ? source === 'test_sim:' + session : !source?.startsWith('test_sim:');
}

export type ActReportAnswer = {
  source?: string;
  question_id: string;
  is_correct: boolean;
  created_at: string | null;
  time_spent_ms?: number | null;
};
export type ActReportMetric = { name: string; total: number; correct: number };
export type ActReportCategory = ActReportMetric & { subcategories?: ActReportMetric[] };
export type ActItemResult = 'correct' | 'incorrect' | 'unanswered';

/** One question as the report draws it: position is 1-based within
 *  the section, in the order the student saw the questions. */
export type ActReportItem = {
  position: number;
  questionId: string;
  displayCode: string | null;
  category: string;
  subcategory: string | null;
  difficulty: number | null;
  isModeling: boolean;
  result: ActItemResult;
  timeMs: number;
};

export function buildActSectionRows(
  questionIds: string[],
  questions: ActReportQuestion[],
  answers: ActReportAnswer[],
  scores: Record<string, unknown>,
  finishedAt: string | null,
) {
  const questionById = new Map(questions.map((question) => [question.id, question]));
  const answerById = new Map<string, ActReportAnswer>();
  for (const answer of [...answers].sort((left, right) =>
    (left.created_at ?? '').localeCompare(right.created_at ?? ''),
  )) {
    if (finishedAt && (!answer.created_at || Date.parse(answer.created_at) > Date.parse(finishedAt))) continue;
    if (!answerById.has(answer.question_id)) answerById.set(answer.question_id, answer);
  }
  return ACT_SECTIONS.map((section) => {
    const categories = new Map<string, ActReportCategory>();
    const items: ActReportItem[] = [];
    let total = 0;
    let correct = 0;
    let attempted = 0;
    let timeMs = 0;
    for (const questionId of new Set(questionIds)) {
      const question = questionById.get(questionId);
      if (question?.section !== section) continue;
      const answer = answerById.get(questionId);
      const itemTime = Math.max(0, answer?.time_spent_ms ?? 0);
      total += 1;
      if (answer) attempted += 1;
      if (answer?.is_correct) correct += 1;
      timeMs += itemTime;
      const name = question.category || 'Uncategorized';
      items.push({
        position: items.length + 1,
        questionId,
        displayCode: actDisplayCode(question),
        category: name,
        subcategory: question.subcategory || null,
        difficulty: typeof question.difficulty === 'number' && Number.isFinite(question.difficulty)
          ? question.difficulty : null,
        isModeling: question.is_modeling === true,
        result: !answer ? 'unanswered' : answer.is_correct ? 'correct' : 'incorrect',
        timeMs: itemTime,
      });
      const category = categories.get(name) ?? { name, total: 0, correct: 0 };
      category.total += 1;
      if (answer?.is_correct) category.correct += 1;
      if (section === 'math' && question.subcategory) {
        const children = category.subcategories ??= [];
        let child = children.find((entry) => entry.name === question.subcategory);
        if (!child) {
          child = { name: question.subcategory, total: 0, correct: 0 };
          children.push(child);
        }
        child.total += 1;
        if (answer?.is_correct) child.correct += 1;
      }
      categories.set(name, category);
    }
    const scaled = scores[`${section}_scaled`];
    // Modeling only exists on Math, and only forms whose import tagged
    // it; an untagged form reports nothing rather than 0 of 0.
    const modelingItems = section === 'math' ? items.filter((item) => item.isModeling) : [];
    return {
      section,
      label: sectionLabel(section),
      raw: { total, correct },
      attempted,
      timeMs,
      scaled: typeof scaled === 'number' && Number.isFinite(scaled) ? scaled : null,
      categories: [...categories.values()].map((category) => ({
        ...category,
        ...(category.subcategories ? { subcategories: category.subcategories.sort((left, right) => left.name.localeCompare(right.name)) } : {}),
      })).sort((left, right) => left.name.localeCompare(right.name)),
      items,
      modeling: modelingItems.length > 0
        ? {
          name: 'Modeling',
          total: modelingItems.length,
          correct: modelingItems.filter((item) => item.result === 'correct').length,
        } satisfies ActReportMetric
        : null,
    };
  }).filter((row) => row.raw.total > 0);
}
