import { assertWriter, requireRole } from '@/lib/api/auth';
import { apiRoute, fail, ok } from '@/lib/api/response';
import { logger } from '@/lib/api/logger';
import { FEEDBACK_ROLES, parseFeedback } from '@/lib/feedback/report';

const handlePost = apiRoute(async (request: Request) => {
  const ctx = await requireRole(FEEDBACK_ROLES);
  assertWriter(ctx);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return fail('Invalid request origin', 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return fail('Expected JSON', 415);

  const report = parseFeedback(await request.json().catch(() => null));
  if (!report) return fail('Check the report details and try again.');
  const { error } = await ctx.supabase.from('bug_reports').insert({
    ...report,
    reporter_id: ctx.user.id,
    created_by: ctx.user.email ?? null,
    reporter_role: ctx.profile.role,
    browser: request.headers.get('user-agent')?.slice(0, 512) || null,
    app_revision: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 64) ?? null,
  });
  if (error) {
    // A retry after a lost response confirms the original submission.
    if (error.code === '23505' && error.message.includes('bug_reports_reporter_submission_key')) return ok({});
    logger.error({ event: 'teacher_feedback_insert', code: error.code }, 'Failed to save website feedback');
    return fail('Your feedback could not be saved. Please try again.', 500);
  }
  return ok({}, { status: 201 });
});

export async function POST(request: Request) {
  return handlePost(request);
}
