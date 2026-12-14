import { revalidatePath } from 'next/cache';

// Invalidate on lifecycle transitions, never on each answer or cursor move.
export function invalidatePracticeSessions() {
  revalidatePath('/dashboard');
  revalidatePath('/practice/start');
  revalidatePath('/practice/history');
}

export function invalidatePracticeTests() {
  revalidatePath('/dashboard');
  revalidatePath('/practice/tests');
  revalidatePath('/assignments');
}
