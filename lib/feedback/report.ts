export const FEEDBACK_CATEGORIES = {
  bug: 'Bug report',
  feature: 'Feature request',
} as const;

export type FeedbackCategory = keyof typeof FEEDBACK_CATEGORIES;
export const MAX_DESCRIPTION = 4000;
export const FEEDBACK_ROLES = ['teacher', 'manager', 'admin'] as const;

export function canSendFeedback(user: { role?: string | null; isDemo?: boolean }) {
  return !user.isDemo && FEEDBACK_ROLES.some(role => role === user.role);
}

export function parseFeedback(input: unknown) {
  if (!input || typeof input !== 'object') return null;
  const { category, description, pagePath, viewport, submissionKey } = input as Record<string, unknown>;
  if (category !== 'bug' && category !== 'feature') return null;
  if (typeof description !== 'string' || !description.trim() || description.length > MAX_DESCRIPTION) return null;
  if (typeof submissionKey !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(submissionKey)) return null;
  // Never store query values or fragments, which can carry names and tokens.
  const path = typeof pagePath === 'string' ? pagePath.split(/[?#]/, 1)[0] : '';
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || /\s/.test(path) || path.length > 2048) return null;

  const message = description.trim();
  const firstLine = Array.from(message.split(/\r?\n/, 1)[0]);
  return {
    category,
    description: message,
    title: firstLine.length > 100 ? firstLine.slice(0, 99).join('').trimEnd() + '…' : firstLine.join(''),
    page_path: path,
    viewport: typeof viewport === 'string' && /^\d{1,5} × \d{1,5}$/.test(viewport) ? viewport : null,
    submission_key: submissionKey,
  };
}
