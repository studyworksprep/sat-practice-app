import { buildLessonCheckRollup, resolveLessonProgress, tallyFirstTry } from './progress-report.mjs';

// editionFor shares a block array within each edition. Two editions can have
// the same number of steps while asking entirely different questions.
export function buildLessonRoster(currentBlocks, rows, studentCount, editionFor) {
  const editions = new Set();
  const byStudent = new Map();
  // Students without progress will start the current edition.
  if (rows.length < studentCount) editions.add(currentBlocks);
  for (const row of rows) {
    const { blocks, historical } = editionFor(row);
    editions.add(blocks);
    const resolved = resolveLessonProgress(blocks, row);
    byStudent.set(row.student_id, {
      completedBlocks: resolved.completedBlockIds.length,
      totalBlocks: blocks.length,
      historical,
      completedAt: row.completed_at,
      hasStaleProgress: resolved.hasStale,
      ...tallyFirstTry(blocks, resolved.checkAnswers),
    });
  }

  const [onlyEdition] = editions;
  return {
    byStudent,
    editionCount: editions.size,
    // Fallback for students without progress. Other students use totalBlocks.
    totalBlocks: editions.size === 1 ? onlyEdition.length : currentBlocks.length,
    rollup: editions.size === 1 ? buildLessonCheckRollup(onlyEdition, rows) : [],
  };
}
