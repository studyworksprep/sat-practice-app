// Bring a pasted lesson spec (docs/lesson-json-authoring-guide.md) into
// the blocks an editor is holding in memory. Nothing is written here:
// the caller shows the result and the author saves the draft as usual.
// Same compiler and validator as the admin import pages.

import { compileLessonTemplateSpec, parseLessonTemplateSpecText } from './template-import.mjs';
import { validateLessonBlocks } from './lesson-validation.mjs';
import { reconcileBlockRows } from './block-identity.ts';

export type ImportMode = 'append' | 'replace';

type AnyBlock = {
  id?: string;
  source_block_id?: string | null;
  block_type?: string;
  content?: Record<string, unknown> | null;
};
type Issue = { severity?: string; path?: string; message?: string; blockId?: string | null };

export type ImportResult =
  | { ok: false; errors: string[] }
  | {
      ok: true;
      /** The whole block list after the import, in order. */
      blocks: AnyBlock[];
      /** How many of those blocks came from the pasted spec. */
      added: number;
      warnings: string[];
      title?: string;
      description?: string;
    };

const isFinish = (block: AnyBlock) => block.block_type === 'lesson_complete';

export function importSpecIntoBlocks(text: string, existing: AnyBlock[], mode: ImportMode): ImportResult {
  if (!text.trim()) return { ok: false, errors: ['Paste the lesson JSON first.'] };
  const parsed = parseLessonTemplateSpecText(text);
  if (parsed.error) return { ok: false, errors: [`This isn’t valid JSON: ${parsed.error}`] };

  const kept = mode === 'append' ? existing : [];
  const compiled = compileLessonTemplateSpec(parsed.spec, {
    existingBlockIds: kept.map((block) => block.id).filter(Boolean),
    existingContentIds: kept.map((block) => block.content?.id).filter(Boolean),
  });
  const issues = compiled.issues as Issue[];
  const describe = (issue: Issue) => (issue.path ? `${issue.path}: ${issue.message}` : String(issue.message));
  const compileErrors = issues.filter((issue) => issue.severity === 'error');
  if (compileErrors.length > 0) return { ok: false, errors: compileErrors.map(describe) };
  const imported = compiled.blocks as AnyBlock[];
  if (imported.length === 0) return { ok: false, errors: ['The JSON has no blocks.'] };

  // A lesson has one finish screen and it comes last. New blocks go in
  // front of an existing one; a second one is the author's to resolve.
  if (kept.some(isFinish) && imported.some(isFinish)) {
    return {
      ok: false,
      errors: ['This lesson already has a finish screen. Remove it here or from the JSON, then import again.'],
    };
  }
  // Replacing a lesson with a reworded copy of itself must not lose what
  // students did on it. Progress is keyed by block, so an imported block
  // that is recognisably one already here (same text, or the same
  // author-set id) keeps that block's identity. Same rule as the admin
  // import (block-identity.ts).
  const matched = mode === 'replace' ? carryIdentity(existing, imported) : imported;
  const blocks = [...kept.filter((block) => !isFinish(block)), ...matched, ...kept.filter(isFinish)];

  const validation = validateLessonBlocks(
    blocks.map((block, index) => ({ ...block, id: block.id ?? block.content?.id ?? `index:${index}` })),
  );
  if (!validation.ok) {
    return {
      ok: false,
      errors: (validation.errors as Issue[]).map((issue) => `${issue.blockId ?? 'A block'}: ${issue.message}`),
    };
  }

  const importedIds = new Set(matched.map((block) => String(block.id ?? block.content?.id)));
  return {
    ok: true,
    blocks,
    added: imported.length,
    warnings: [
      ...issues.filter((issue) => issue.severity === 'warning' && issue.path !== 'title' && issue.path !== 'description'),
      // Only what the pasted blocks raise; notes on blocks already here are not news.
      ...((validation.warnings ?? []) as Issue[]).filter((issue) => importedIds.has(String(issue.blockId))),
    ].map(describe),
    title: typeof compiled.lessonMetadata.title === 'string' ? compiled.lessonMetadata.title : undefined,
    description:
      typeof compiled.lessonMetadata.description === 'string' ? compiled.lessonMetadata.description : undefined,
  };
}

function carryIdentity(existing: AnyBlock[], imported: AnyBlock[]): AnyBlock[] {
  const stored = existing.filter((block) => block.id && block.block_type);
  const byId = new Map(stored.map((block) => [String(block.id), block]));
  const plan = reconcileBlockRows(
    stored.map((block, index) => ({
      id: String(block.id),
      block_type: String(block.block_type),
      content: block.content ?? {},
      sort_order: index,
    })),
    // Compiler ids (text_1, raw_2) are positions, not stored ids.
    imported.map((block) => ({ block_type: String(block.block_type), content: block.content ?? {} })),
  );
  return imported.map((block, index) => {
    const match = plan.rows[index]?.id ? byId.get(String(plan.rows[index].id)) : undefined;
    return match ? { ...block, id: match.id, source_block_id: match.source_block_id ?? null } : block;
  });
}
