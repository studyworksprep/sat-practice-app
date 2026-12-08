// Sign in as — the "you are signed in as someone else" marker.
//
// Server half. Each role-tree layout renders this; it shows nothing on
// an ordinary request. During a session it mounts the pill (name, role,
// Exit) over whatever page the target would see, runner surfaces
// included.

import { requireUser } from '@/lib/api/auth';
import { endActAs } from './actions';
import { ActAsPill } from './ActAsPill';

export async function ActAsBanner() {
  let ctx;
  try {
    ctx = await requireUser();
  } catch {
    return null;
  }
  if (!ctx.actingAs) return null;

  // The cached profile carries only the first name.
  const { data: person } = await ctx.supabase
    .from('profiles')
    .select('first_name, last_name')
    .eq('id', ctx.user.id)
    .maybeSingle();
  const name =
    [person?.first_name, person?.last_name].filter(Boolean).join(' ') ||
    ctx.user.email ||
    'another user';

  return <ActAsPill name={name} role={ctx.profile.role} exitAction={endActAs} />;
}
