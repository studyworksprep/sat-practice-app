import { teacherCheckoutItem } from '@/lib/billing/teacher-pricing.mjs';
import { studentCheckoutItem } from '@/lib/billing/student-pricing.mjs';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { requireUser, assertNotActingAs } from '@/lib/api/auth';
import { legacyApiRoute } from '@/lib/api/response';
import { userHasAccess } from '@/lib/subscription';
import { planForRole, checkoutReturnPath } from '@/lib/billing/plan-for-role';

let _stripe;
function getStripe() {
  if (!_stripe) _stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  return _stripe;
}

const PRICE_IDS = {
  student: process.env.STRIPE_STUDENT_PRICE_ID,
  teacher: process.env.STRIPE_TEACHER_PRICE_ID,
};

// POST /api/billing/create-checkout
// Creates a Stripe Checkout session for the authenticated user.
// Body: { plan?: 'student' | 'teacher' } — optional, and only accepted
// when it matches the plan the account's role allows (planForRole). A
// tutor buys the teacher plan; everyone else the student plan.
export const POST = legacyApiRoute(async (request) => {
  const ctx = await requireUser();
  // Nobody buys a plan on someone else's behalf ("Sign in as").
  assertNotActingAs(ctx);
  const { user, profile: authProfile, supabase } = ctx;

  const body = await request.json().catch(() => ({}));
  const plan = planForRole(authProfile?.role);
  if (!plan) {
    return NextResponse.json({ error: 'Your account has full access. No subscription needed.' }, { status: 400 });
  }
  if (body?.plan && body.plan !== plan) {
    return NextResponse.json({
      error: plan === 'teacher'
        ? 'Tutor accounts use the Teacher plan.'
        : 'Student accounts use the Student plan.',
    }, { status: 400 });
  }
  const priceId = PRICE_IDS[plan];

  if (!priceId) {
    return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
  }

  // Check if user already has an active subscription
  const { data: existing } = await supabase
    .from('subscriptions')
    .select('id, status')
    .eq('user_id', user.id)
    .in('status', ['active', 'trialing'])
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ error: 'You already have an active subscription. Manage it from your account settings.' }, { status: 400 });
  }

  // Refuse only a user who already has access (staff, a Studyworks
  // tutor, a sponsored student, an entitlement). This used to test
  // profiles.subscription_exempt, which the one-way roster trigger left
  // set on students whose sponsorship had ended — so they could neither
  // get in nor pay.
  const access = await userHasAccess(supabase, user.id);
  if (access.hasAccess) {
    return NextResponse.json({ error: 'Your account has full access. No subscription needed.' }, { status: 400 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('email')
    .eq('id', user.id)
    .maybeSingle();

  const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_SITE_URL || 'https://studyworks.io';

  // The price follows the auth account's creation date, which the
  // access token does not carry: ask for the record, and refuse to
  // guess a price without it.
  const { data: record } = await supabase.auth.getUser();
  const accountCreatedAt = record?.user?.created_at;
  if (!accountCreatedAt) {
    return NextResponse.json({ error: 'We could not confirm your account. Please try again.' }, { status: 503 });
  }

  const session = await getStripe().checkout.sessions.create({
    mode: 'subscription',
    payment_method_types: ['card'],
    customer_email: profile?.email || user.email,
    line_items: [plan === 'student'
      ? studentCheckoutItem(priceId, accountCreatedAt)
      : teacherCheckoutItem(priceId, accountCreatedAt)],
    metadata: {
      user_id: user.id,
      plan,
    },
    success_url: `${origin}${checkoutReturnPath(plan)}`,
    cancel_url: `${origin}/subscribe?checkout=canceled`,
    subscription_data: {
      metadata: {
        user_id: user.id,
        plan,
      },
      trial_period_days: 7,
    },
  });

  return NextResponse.json({ url: session.url });
});
