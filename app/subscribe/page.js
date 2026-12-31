import { teacherPriceLabel } from '@/lib/billing/teacher-pricing.mjs';
import { studentPriceLabel } from '@/lib/billing/student-pricing.mjs';
// Plan selection / checkout entry. Anyone landing here who already
// has access (paid sub, exempt, or admin/manager role) is bounced
// to /dashboard server-side — the legacy version flashed the picker
// briefly before a useEffect-driven redirect. Anonymous visitors
// see the picker too; Stripe checkout will route them through login
// before billing starts.

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { userHasAccess } from '@/lib/subscription';
import { planForRole, homePathForRole } from '@/lib/billing/plan-for-role';
import { SubscribeClient } from './SubscribeClient';
import { ActAsBanner } from '@/lib/act-as/ActAsBanner';
import { publicPageMetadata } from '@/lib/config/site';

export const dynamic = 'force-dynamic';

export const metadata = publicPageMetadata({
  path: '/subscribe',
  title: 'Plans & pricing — Studyworks',
  description:
    'Studyworks plans for students and tutors. Students working with a ' +
    'Studyworks Prep tutor get full access at no cost.',
});

export default async function SubscribePage(props) {
  const searchParams = (await props.searchParams) ?? {};
  const canceled = searchParams.checkout === 'canceled';

  let signedIn = false;
  const prospectiveSignup = new Date().toISOString();
  const studentPrice = studentPriceLabel(prospectiveSignup);
  const teacherPrice = teacherPriceLabel(prospectiveSignup);
  let accountPrice = null;
  let hasAccess = false;
  let role = null;
  let onlyPlan = null;
  try {
    const ctx = await requireUser();
    signedIn = true;
    role = ctx.profile?.role ?? null;
    // Signed-in users see only the plan their role can buy.
    onlyPlan = planForRole(role);
    const access = await userHasAccess(ctx.supabase, ctx.user.id);
    hasAccess = access.hasAccess;
    if (!hasAccess && onlyPlan) {
      // Quote a personal rate only from the same auth timestamp as checkout.
      const { data: record } = await ctx.supabase.auth.getUser();
      const createdAt = record?.user?.created_at;
      if (createdAt && Number.isFinite(Date.parse(createdAt))) {
        accountPrice = onlyPlan === 'teacher'
          ? teacherPriceLabel(createdAt) : studentPriceLabel(createdAt);
      }
    }
  } catch {
    // Visitors see both plans. A signed-in user without a verified
    // signup date can confirm their rate at checkout.
  }

  if (hasAccess) redirect(homePathForRole(role));

  return (
    <>
      {/* "Sign in as" an unsubscribed student lands here (the proxy
          sends them, as it would the student); this is the way out. */}
      <ActAsBanner />
      <SubscribeClient
        teacherPrice={teacherPrice}
        studentPrice={studentPrice}
        accountPrice={accountPrice}
        canceled={canceled}
        signedIn={signedIn}
        onlyPlan={onlyPlan}
      />
    </>
  );
}
