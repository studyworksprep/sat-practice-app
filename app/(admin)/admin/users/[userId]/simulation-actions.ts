'use server';

import { revalidatePath } from 'next/cache';
import { requireRole, requireServiceRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import { logger } from '@/lib/api/logger';
import { rateLimit } from '@/lib/api/rateLimit';
import { simulationCatalog, readTargets, readScenario } from '@/lib/admin/simulation-catalog';
import { buildScenario } from '@/lib/admin/build-simulation';
import { SimulationError } from '@/lib/admin/simulate-answers';
import type { Receipt } from '@/lib/admin/simulation-scenarios';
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
    const { supabase, user } = await authorize(student);
    const { service } = await requireServiceRole('Read simulation receipts for a flagged test student', {
      allowedRoles: ['admin'],
    });
    const [choices, receipts] = await Promise.all([
      simulationCatalog(supabase, student),
      service.rpc('test_student_scenarios', {
        p_actor: user.id, p_student: student, p_confirm: '', p_request: { op: 'list' },
      }),
    ]);
    if (receipts.error) throw receipts.error;
    return actionOk({ choices, receipts: receipts.data as unknown as Receipt[] });
  } catch (err) { return failure(err); }
}

export async function simulateAttempt(student: string, fd: FormData) {
  try {
    const { supabase, user, email } = await authorize(student);
    const confirm = String(fd.get('confirm') ?? '').trim();
    if (!confirm || confirm.toLowerCase() !== email.toLowerCase()) return actionFail('Type the current account email.');
    const limit = await rateLimit('test-simulation:' + user.id, { limit: 10, windowMs: 60000 });
    if (!limit.ok) return actionFail('Please wait a minute before generating another attempt.');
    const { service } = await requireServiceRole('Manage simulations for a flagged test student', {
      allowedRoles: ['admin'],
    });
    const call = async (request: unknown) => {
      const { data, error } = await service.rpc('test_student_scenarios', {
        p_actor: user.id, p_student: student, p_confirm: confirm, p_request: request as Json,
      });
      if (error?.code === 'P0001') throw new SimulationError(error.message);
      if (error || !data) throw error;
      revalidatePath('/admin/users/' + student);
      revalidatePath('/dashboard');
      revalidatePath('/assignments');
      revalidatePath('/practice/tests');
      revalidatePath('/tutor/students/' + student);
      revalidatePath('/tutor/assignments');
      return data;
    };
    const undo = fd.get('undo');
    if (undo != null) {
      if (typeof undo !== 'string' || !/^[a-f0-9-]{36}$/i.test(undo)) return actionFail('Select a simulation.');
      const result = await call({ op: 'undo', id: undo }) as { assignment: string | null };
      if (result.assignment) revalidatePath('/tutor/assignments/' + result.assignment);
      logger.info({ event: 'test_simulation_undo', actor: user.id, student, id: undo }, 'Removed simulation');
      return actionOk({ message: 'Simulation removed. Other attempts were preserved.', href: '' });
    }
    const choices = await simulationCatalog(supabase, student);
    const choice = choices.find(c => c.key === fd.get('choice'));
    if (!choice || (choice.revision ?? '') !== fd.get('revision')) return actionFail('This selection changed. Reopen the simulator.');
    const plan = readScenario(choice, fd);
    const targets = plan.mode === 'overdue' || (plan.mode === 'partial' && choice.sections.length)
      ? {} : readTargets(choice, fd);
    if (plan.mode === 'series' && choice.kind === 'set' && targets.accuracy == null) {
      return actionFail('Choose a final accuracy for the series.');
    }
    const runs = await buildScenario(service, student, choice, targets, plan);
    const saved = await call({ op: 'generate', runs }) as { run: string; assignment: string | null }[];
    const last = saved[saved.length - 1];
    logger.info({ event: 'test_simulation', actor: user.id, student, kind: choice.kind, count: saved.length,
      mode: plan.mode, id: last.run }, 'Created simulated work');
    if (last.assignment) revalidatePath('/tutor/assignments/' + last.assignment);
    const href = plan.mode === 'overdue' || plan.mode === 'partial' ? ''
      : choice.sections.length ? '/tutor/students/' + student + '/tests/' + last.run + '/results'
      : '/tutor/assignments/' + last.assignment + '/students/' + student;
    const message = runs.length > 1 ? runs.length + ' attempts over ' + plan.weeks + ' weeks · '
      + runs[0].message + ' → ' + runs[runs.length - 1].message : runs[0].message;
    return actionOk({ message: choice.label + ' · ' + message, href });
  } catch (err) { return failure(err); }
}
