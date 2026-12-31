// Server Actions for the ACT forms admin (Phase 3 multi-section test
// mode). Two settings per form: the format (classic / enhanced) that
// keys section timings, the break and the composite rule in
// lib/practice/act-test-plan.ts, and the kind (released exam / online
// practice test) that drives completeness checks and the student-
// facing label. Admin-only (requireRole); RLS double-gates the write
// through act_forms_admin_write.

'use server';

import { assessActQuestions } from '@/lib/practice/act-format-detection';
import { loadActFormQuestions } from '@/lib/practice/load-act-form-questions';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import type { ActionResult } from '@/lib/types';
import { isActFormat, isActFormKind } from '@/lib/practice/act-test-plan';
import { defaultActFormName } from '@/lib/practice/act-form-names';

export async function setActFormFormat(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  let ctx;
  try {
    ctx = await requireRole(['admin']);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { supabase, user } = ctx as { supabase: any; user: { id: string } };

  const sourceTest = String(formData.get('source_test') ?? '').trim();
  const format = String(formData.get('format') ?? '').trim();
  if (!sourceTest) return actionFail('source_test required');
  if (!isActFormat(format)) return actionFail('Unknown format.');

  // Only forms that exist in the bank get a settings row.
  const { count } = await supabase
    .from('act_questions')
    .select('id', { count: 'exact', head: true })
    .eq('source_test', sourceTest);
  if (!count) return actionFail('No questions carry that form name.');

  const { error } = await supabase
    .from('act_forms')
    .upsert(
      { source_test: sourceTest, format, updated_at: new Date().toISOString(), updated_by: user.id },
      { onConflict: 'source_test' },
    );
  if (error) return actionFail(error.message);

  revalidatePath('/admin/act/forms');
  revalidatePath('/practice/tests');
  return actionOk();
}

export async function setActFormKind(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  let ctx;
  try {
    ctx = await requireRole(['admin']);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { supabase, user } = ctx as { supabase: any; user: { id: string } };

  const sourceTest = String(formData.get('source_test') ?? '').trim();
  const kind = String(formData.get('kind') ?? '').trim();
  if (!sourceTest) return actionFail('source_test required');
  if (!isActFormKind(kind)) return actionFail('Unknown kind.');

  const { count } = await supabase
    .from('act_questions')
    .select('id', { count: 'exact', head: true })
    .eq('source_test', sourceTest);
  if (!count) return actionFail('No questions carry that form name.');

  let inferredFormat;
  const { data: existing, error: settingsError } = await supabase.from('act_forms')
    .select('format').eq('source_test', sourceTest).maybeSingle();
  if (settingsError) return actionFail('Could not load ACT format settings.');
  if (!existing) {
    try {
      const { data: questions } = await loadActFormQuestions(supabase, sourceTest);
      const detection = assessActQuestions(questions, { sourceTest });
      if (!detection.format || detection.reviewReason) return actionFail('Review the format before saving the kind.');
      inferredFormat = detection.format;
    } catch { return actionFail('Could not check ACT counts.'); }
  }
  const { error } = await supabase
    .from('act_forms')
    .upsert(
      { source_test: sourceTest, kind, ...(inferredFormat ? { format: inferredFormat } : {}), updated_at: new Date().toISOString(), updated_by: user.id },
      { onConflict: 'source_test' },
    );
  if (error) return actionFail(error.message);

  revalidatePath('/admin/act/forms');
  revalidatePath('/practice/tests');
  return actionOk();
}

/** Student-facing name. Blank (or the derived default itself) clears
 *  the override so the form follows lib/practice/act-form-names.ts. */
export async function setActFormDisplayName(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult<{ data: { name: string; custom: boolean } }>> {
  let ctx;
  try {
    ctx = await requireRole(['admin']);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { supabase, user } = ctx as { supabase: any; user: { id: string } };

  const sourceTest = String(formData.get('source_test') ?? '').trim();
  const raw = String(formData.get('display_name') ?? '').trim().replace(/\s+/g, ' ');
  if (!sourceTest) return actionFail('source_test required');
  if (raw.length > 80) return actionFail('Keep the name under 80 characters.');
  const fallback = defaultActFormName(sourceTest);
  const displayName = raw && raw !== fallback ? raw : null;

  const { count } = await supabase
    .from('act_questions')
    .select('id', { count: 'exact', head: true })
    .eq('source_test', sourceTest);
  if (!count) return actionFail('No questions carry that form name.');

  let inferredFormat;
  const { data: existing, error: settingsError } = await supabase.from('act_forms')
    .select('format').eq('source_test', sourceTest).maybeSingle();
  if (settingsError) return actionFail('Could not load ACT format settings.');
  if (!existing) {
    try {
      const { data: questions } = await loadActFormQuestions(supabase, sourceTest);
      const detection = assessActQuestions(questions, { sourceTest });
      if (!detection.format || detection.reviewReason) return actionFail('Review the format before saving the name.');
      inferredFormat = detection.format;
    } catch { return actionFail('Could not check ACT counts.'); }
  }
  const { error } = await supabase
    .from('act_forms')
    .upsert(
      { source_test: sourceTest, display_name: displayName, ...(inferredFormat ? { format: inferredFormat } : {}), updated_at: new Date().toISOString(), updated_by: user.id },
      { onConflict: 'source_test' },
    );
  if (error) return actionFail(error.message);

  revalidatePath('/admin/act/forms');
  revalidatePath('/practice/tests');
  return actionOk({ name: displayName ?? fallback, custom: displayName != null });
}
