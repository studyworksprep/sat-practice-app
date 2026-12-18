// A full rewrite can replace every block while preserving the lesson ID.
// Resolve each person's work against ONE edition. Partial edits and mixed
// records keep the normal current-block and stale-answer handling.
export async function resolveLessonEditions({ lesson, blocks, progressRows, profile }, readHistory) {
  const current = { blocks, title: lesson?.title, historical: false };
  const matches = new Map();
  const editionFor = row => matches.get(row) ?? current;
  if (!lesson?.id || lesson.status !== 'published' || lesson.visibility !== 'shared'
      || !profile?.id || profile.is_demo || !blocks.length
      || blocks.some(block => block.lesson_id !== lesson.id)) return editionFor;

  const staff = ['teacher', 'manager', 'admin'].includes(profile.role);
  const currentIds = new Set(blocks.map(block => block.id));
  const pending = [];
  for (const row of progressRows) {
    if (!row?.student_id || row.lesson_id !== lesson.id || (!staff && row.student_id !== profile.id)) continue;
    const started = Date.parse(row.started_at);
    const ids = [...(row.completed_blocks ?? []), ...Object.keys(row.check_answers ?? {})];
    if (Number.isFinite(started) && ids.length && !ids.some(id => currentIds.has(id))) {
      pending.push({ row, started, ids });
    }
  }
  if (!pending.length) return editionFor;

  // One read per lesson, including for an entire assignment roster. Failures
  // propagate to the load error instead of silently starting a new attempt.
  const since = new Date(Math.min(...pending.map(p => p.started))).toISOString();
  const history = await readHistory(lesson.id, since);
  for (const version of history) {
    const prior = version.lesson;
    if (prior?.id !== lesson.id || prior.status !== 'published' || prior.visibility !== 'shared'
        || !Array.isArray(version.blocks) || !version.blocks.length
        || version.blocks.some(b => !b?.id || b.lesson_id !== lesson.id || currentIds.has(b.id))) continue;
    const priorIds = new Set(version.blocks.map(b => b.id));
    const replaced = Date.parse(version.created_at);
    const edition = {
      historical: true,
      title: prior.title,
      blocks: version.blocks.map(({ id, sort_order, block_type, content }) =>
        ({ id, sort_order, block_type, content })).sort((a, b) => a.sort_order - b.sort_order),
    };
    for (const { row, started, ids } of pending) {
      if (!matches.has(row) && started < replaced && ids.every(id => priorIds.has(id))) {
        matches.set(row, edition);
      }
    }
    if (matches.size === pending.length) break;
  }
  return editionFor;
}
