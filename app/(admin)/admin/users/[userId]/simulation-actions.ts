'use server';

import { revalidatePath } from 'next/cache';
import { requireRole, requireServiceRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import { logger } from '@/lib/api/logger';
import { rateLimit } from '@/lib/api/rateLimit';
import { simulationCatalog, readTargets } from '@/lib/admin/simulation-catalog';
import { buildSimulation } from '@/lib/admin/build-simulation';
import { SimulationError } from '@/lib/admin/simulate-answers';
import type { Json } from '@/lib/types/database';

async function authorize(student: string) {
  const { supabase, user, profile } = await requireRole(['admin']);
  if (profile.is_demo || typeof student !== 'string' || !/^[\da-f-]{36}$/i.test(student)) {
    throw new SimulationError('Choose a test student.');
  }
  const { data, error } = await supabase.from('profiles').select('email').eq('id', student)
    .eq('role', 'student').eq('is_demo', false).eq('is_test', true).maybeSingle();
  if (error || !data?.email) throw new SimulationError('Choose a flagged test student with an email.');
  return { supabase, user, email: data.email };
}

function failure(err: unknown) {
  if (err instanceof ApiError || err instanceof SimulationError) return actionFail(err.message);
  logger.error({ event: 'test_simulation_error', code: (err as { code?: string })?.code }, 'Test simulation failed');
  return actionFail('Could not verify the simulation. Refresh the account before trying again.');
}

export async function loadSimulations(student: string) {
  try {
    const { supabase } = await authorize(student);
    return actionOk(await simulationCatalog(supabase, student));
  } catch (err) { return failure(err); }
}

export async function simulateAttempt(student: string, fd: FormData) {
  try {
    const { supabase, user, email } = await authorize(student);
    const confirm = String(fd.get('confirm') ?? '').trim();
    if (!confirm || confirm.toLowerCase() !== email.toLowerCase()) return actionFail('Type the current account email.');
    const limit = await rateLimit('test-simulation:' + user.id, { limit: 10, windowMs: 60000 });
    if (!limit.ok) return actionFail('Please wait a minute before generating another attempt.');
    const choices = await simulationCatalog(supabase, student);
    const choice = choices.find(c => c.key === fd.get('choice'));
    if (!choice || (choice.revision ?? '') !== fd.get('revision')) return actionFail('This selection changed. Reopen the simulator.');
    const targets = readTargets(choice, fd);
    const { service } = await requireServiceRole('Build and save an admin simulation for a flagged test student', {
      allowedRoles: ['admin'],
    });
    const run = await buildSimulation(service, student, choice, targets);
    const { data: id, error } = await service.rpc('simulate_student_attempt', {
      p_actor: user.id, p_student: student, p_confirm: confirm, p_run: run as unknown as Json,
    });
    if (error?.code === 'P0001') return actionFail(error.message);
    if (error || !id) throw error;
    logger.info({ event: 'test_simulation', actor: user.id, student, kind: run.kind, id }, 'Created simulated attempt');
    revalidatePath('/admin/users/' + student);
    revalidatePath('/dashboard');
    revalidatePath('/assignments');
    if (choice.assignment) revalidatePath('/tutor/assignments/' + choice.assignment);
    const href = run.kind === 'sat' || run.kind === 'act' ? '/tutor/students/' + student + '/tests/' + id + '/results'
      : '/tutor/assignments/' + choice.assignment + '/students/' + student;
    return actionOk({ message: choice.label + ' · ' + run.message, href });
  } catch (err) { return failure(err); }
}
