// Client island for the Account page. Renders four sections —
// profile, practice experience, teachers, subscription — from
// snapshot data passed in by the Server Component. Forms call Server
// Actions via useActionState; success messages clear after a few
// seconds so the page stays calm. No fetch, no useEffect.

'use client';

import { useActionState, useState, useTransition } from 'react';
import { DETOUR_COPY } from '@/lib/practice/detour-preference.mjs';
import { TIME_ACCOMMODATIONS, TIME_ACCOMMODATION_LABELS } from '@/lib/practice/time-accommodation';
import { Button } from '@/lib/ui/Button';
import { Card } from '@/lib/ui/Card';
import { Toggle } from '@/lib/ui/Toggle';
import { ManagePortalButton } from './billing/ManagePortalButton';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { useRouter } from 'next/navigation';
import { ActionLink } from '@/lib/ui/ActionLink';
import { InfoTip } from '@/lib/ui/InfoTip';
import s from './Account.module.css';

function formatDate(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function AccountClient({
  user,
  profile,
  access,
  subscription,
  teachers,
  detours,
  updateProfileAction,
  updateEmailAction,
  updateDetourPreferenceAction,
  timeAccommodation = 1,
  updateTimeAccommodationAction,
  addTeacherCodeAction,
  leaveTeacherAction,
}) {
  // /account is shared with staff roles; the practice settings only
  // mean anything for someone who actually works question sets.
  const isStudent = profile.role === 'student' || profile.role === 'practice';

  return (
    <main className={s.page}>
      <div className={s.header}>
        <h1 className={s.h1}>Account</h1>
        <Button href="/dashboard" variant="secondary" size="sm">Dashboard</Button>
      </div>

      <ProfileSection
        profile={profile}
        user={user}
        isStudent={isStudent}
        updateProfileAction={updateProfileAction}
        updateEmailAction={updateEmailAction}
      />

      {isStudent && (
        <PracticeExperienceSection
          detours={detours}
          updateDetourPreferenceAction={updateDetourPreferenceAction}
          timeAccommodation={timeAccommodation}
          updateTimeAccommodationAction={updateTimeAccommodationAction}
        />
      )}

      <TeachersSection
        teachers={teachers}
        userRole={profile.role}
        addTeacherCodeAction={addTeacherCodeAction}
        leaveTeacherAction={leaveTeacherAction}
      />

      <SubscriptionSection
        access={access}
        subscription={subscription}
      />
    </main>
  );
}

// ─────────────────────────────────────────────────────────────
// Profile
// ─────────────────────────────────────────────────────────────

function ProfileSection({ profile, user, isStudent, updateProfileAction, updateEmailAction }) {
  const [profileState, submitProfile, profilePending] = useActionState(
    updateProfileAction,
    null,
  );
  const [emailState, submitEmail, emailPending] = useActionState(
    updateEmailAction,
    null,
  );

  return (
    <Card className={s.card}>
      <SectionHeader title="Profile" subtitle="Your name and study targets." />

      <form action={submitProfile} className={s.form}>
        <div className={s.grid2}>
          <Field label="First name" name="first_name" defaultValue={profile.first_name ?? ''} />
          <Field label="Last name" name="last_name" defaultValue={profile.last_name ?? ''} />
        </div>

        <Field
          label="High school"
          name="high_school"
          defaultValue={profile.high_school ?? ''}
        />

        <div className={s.grid2}>
          <Field
            label="Graduation year"
            name="graduation_year"
            type="number"
            inputMode="numeric"
            min={2000}
            max={2100}
            defaultValue={profile.graduation_year ?? ''}
          />
          <Field
            label="Target SAT score"
            name="target_sat_score"
            type="number"
            inputMode="numeric"
            min={400}
            max={1600}
            step={10}
            defaultValue={profile.target_sat_score ?? ''}
          />
        </div>

        {isStudent && <TestDateSummary isoDate={profile.sat_test_date} />}

        <div className={s.formActions}>
          <Button type="submit" variant="primary" size="sm" disabled={profilePending}>
            {profilePending ? 'Saving…' : 'Save profile'}
          </Button>
          <FormStatus state={profileState} successText="Saved." />
        </div>
      </form>

      <div className={s.divider} />

      <form action={submitEmail} className={s.form}>
        <div className={s.eyebrow}>Email address</div>
        <Field
          label={null}
          name="email"
          type="email"
          defaultValue={user.email ?? ''}
          help="Changing your email sends a confirmation link to the new address. The change does not take effect until you click it."
        />
        <div className={s.formActions}>
          <Button type="submit" variant="secondary" size="sm" disabled={emailPending}>
            {emailPending ? 'Sending…' : 'Update email'}
          </Button>
          <FormStatus
            state={emailState}
            successText={
              emailState?.ok && emailState.data?.pending
                ? `Confirmation sent to ${emailState.data.pending}. Click the link in that email to finish the change.`
                : 'Confirmation sent.'
            }
          />
        </div>
      </form>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────
// Practice experience
// ─────────────────────────────────────────────────────────────

function PracticeExperienceSection({
  detours,
  updateDetourPreferenceAction,
  timeAccommodation,
  updateTimeAccommodationAction,
}) {
  // Optimistic local state so the switch moves under the finger; the
  // server value returns on the next render and takes over. Reverts
  // if the write fails.
  const [enabled, setEnabled] = useState(detours.enabled);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  // Standing extended-time accommodation. Same optimistic shape; its
  // own pending/error state so the two controls don't talk over each
  // other.
  const [accommodation, setAccommodation] = useState(timeAccommodation);
  const [timePending, startTimeTransition] = useTransition();
  const [timeError, setTimeError] = useState(null);
  const [timeSaved, setTimeSaved] = useState(false);

  function onAccommodation(next) {
    const prev = accommodation;
    setAccommodation(next);
    setTimeError(null);
    setTimeSaved(false);
    const fd = new FormData();
    fd.set('time_accommodation', String(next));
    startTimeTransition(async () => {
      const res = await updateTimeAccommodationAction(null, fd);
      if (!res?.ok) {
        setAccommodation(prev);
        setTimeError(res?.error ?? 'Could not save');
        return;
      }
      setTimeSaved(true);
    });
  }

  function onToggle(next) {
    setEnabled(next);
    setError(null);
    setSaved(false);
    const fd = new FormData();
    fd.set('practice_detours_enabled', String(next));
    startTransition(async () => {
      const res = await updateDetourPreferenceAction(null, fd);
      if (!res?.ok) {
        setEnabled(!next);
        setError(res?.error ?? 'Could not save');
        return;
      }
      setSaved(true);
    });
  }

  return (
    <Card className={s.card}>
      <SectionHeader
        title="Practice experience"
        subtitle="What happens when a practice set gets rough, and how timed tests are clocked."
      />

      <div className={s.toggleRow}>
        <Toggle
          checked={enabled}
          onChange={onToggle}
          disabled={pending}
          label={DETOUR_COPY.label}
        />
        <div className={s.toggleText}>
          <span className={s.toggleLabel}>
            {DETOUR_COPY.label}
            {!detours.isExplicit && detours.hasAssignedTutor && (
              <InfoTip label="this default">
                Off by default while you have a teacher, so their practice sets
                run the way they built them. Turn it on any time.
              </InfoTip>
            )}
          </span>
          <span className={s.help}>
            {enabled ? DETOUR_COPY.student.on : DETOUR_COPY.student.off}
          </span>
        </div>
      </div>

      <div className={s.formActions}>
        {error && <span className={s.errorMsg}>{error}</span>}
        {!error && pending && <span className={s.help}>Saving…</span>}
        {!error && !pending && saved && <span className={s.successMsg}>Saved.</span>}
      </div>

      <fieldset className={s.radioGroup} disabled={timePending}>
        <legend className={s.toggleLabel}>Extended time on practice tests</legend>
        <span className={s.help}>
          Pre-selected whenever you launch a timed SAT or ACT practice
          test, and used as-is when a tutor&apos;s assignment starts one.
          You can still change it for a single test.
        </span>
        {TIME_ACCOMMODATIONS.map((m) => (
          <label key={m} className={s.radioRow}>
            <input
              type="radio"
              name="time_accommodation"
              value={String(m)}
              checked={accommodation === m}
              onChange={() => onAccommodation(m)}
            />
            <span>{TIME_ACCOMMODATION_LABELS[m]}</span>
          </label>
        ))}
      </fieldset>
      <div className={s.formActions}>
        {timeError && <span className={s.errorMsg}>{timeError}</span>}
        {!timeError && timePending && <span className={s.help}>Saving…</span>}
        {!timeError && !timePending && timeSaved && <span className={s.successMsg}>Saved.</span>}
      </div>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────
// Teachers
// ─────────────────────────────────────────────────────────────

function TeachersSection({ teachers, userRole, addTeacherCodeAction, leaveTeacherAction }) {
  const canAddCode = userRole === 'student' || userRole === 'practice';
  const [state, submit, pending] = useActionState(addTeacherCodeAction, null);
  const [code, setCode] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const [leaving, startLeaving] = useTransition();
  const [leaveError, setLeaveError] = useState(null);
  const router = useRouter();

  async function onLeave(t) {
    const name = [t.first_name, t.last_name].filter(Boolean).join(' ') || t.email || 'this teacher';
    const ok = await confirm({
      title: `Leave ${name}?`,
      body: t.sponsored
        ? `Studyworks sponsors your access through ${name}. If you leave, you'll need a subscription to keep practicing.`
        : `${name} will no longer see your work or be able to give you assignments. You can rejoin with a new invitation code.`,
      confirmLabel: 'Leave teacher',
    });
    if (!ok) return;
    setLeaveError(null);
    startLeaving(async () => {
      const res = await leaveTeacherAction({ teacherId: t.id });
      if (res?.ok) router.refresh();
      else setLeaveError(res?.error ?? 'Could not leave this teacher.');
    });
  }

  return (
    <Card className={s.card}>
      <SectionHeader
        title="Your teachers"
        subtitle={
          canAddCode
            ? 'Enter the invitation or teacher code from your tutor to link your account, so they can give you assignments and track your progress.'
            : 'Teachers and managers manage their rosters from the tutor tools.'
        }
      />

      {teachers.length === 0 ? (
        <div className={s.empty}>You haven&apos;t linked a teacher yet.</div>
      ) : (
        <ul className={s.teacherList}>
          {teachers.map((t) => (
            <li key={t.id} className={s.teacherRow}>
              <div className={s.teacherIdent}>
                <span className={s.teacherName}>
                  {[t.first_name, t.last_name].filter(Boolean).join(' ') || t.email || 'Teacher'}
                </span>
                {t.email && (
                  <span className={s.teacherEmail}>{t.email}</span>
                )}
              </div>
              <div className={s.teacherActions}>
                {t.sponsored ? (
                  <span className={`${s.pill} ${s.pillExempt}`}>Sponsored by Studyworks</span>
                ) : t.subscription_exempt ? (
                  <span className={`${s.pill} ${s.pillExempt}`}>Studyworks</span>
                ) : null}
                {canAddCode && (
                  <Button
                    type="button"
                    variant="remove"
                    size="sm"
                    disabled={leaving}
                    onClick={() => onLeave(t)}
                  >
                    Leave
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {leaveError && <p className={s.leaveError} role="alert">{leaveError}</p>}
      {confirmDialog}

      {canAddCode && (
        <form action={submit} className={s.form}>
          <div className={s.eyebrow}>Add an invitation or teacher code</div>
          <div className={s.codeRow}>
            <input
              type="text"
              name="code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="e.g. K7P3RXM2"
              className={`${s.input} ${s.codeInput}`}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
            <Button type="submit" variant="primary" size="sm" disabled={pending || !code.trim()}>
              {pending ? 'Linking…' : 'Link teacher'}
            </Button>
          </div>
          <FormStatus
            state={state}
            successText={
              state?.ok && state.data?.grantedExemption
                ? 'Linked. Studyworks now sponsors your access at no cost. If you were paying for a subscription, you can cancel it under Billing.'
                : state?.ok
                  ? 'Linked. Your teacher can now assign you work.'
                  : 'Linked.'
            }
          />
        </form>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────
// Subscription
// ─────────────────────────────────────────────────────────────

function SubscriptionSection({ access, subscription }) {
  return (
    <Card className={s.card}>
      <SectionHeader title="Subscription" subtitle="Your access status and billing." />

      <div className={s.statusRow}>
        {access.hasAccess ? (
          <>
            <span className={`${s.dot} ${s.dotActive}`} aria-hidden="true" />
            <span className={s.statusLabel}>Active</span>
            {access.reason === 'exempt' && (
              <span className={`${s.pill} ${s.pillExempt}`}>Exempt</span>
            )}
            {access.reason === 'role' && (
              <span className={`${s.pill} ${s.pillRole}`}>{access.plan || 'Staff'}</span>
            )}
            {access.reason === 'subscription' && (
              <span className={`${s.pill} ${s.pillSub}`}>
                {subscription?.plan ?? 'Subscribed'}
              </span>
            )}
          </>
        ) : (
          <>
            <span className={`${s.dot} ${s.dotInactive}`} aria-hidden="true" />
            <span className={s.statusLabel}>No active subscription</span>
          </>
        )}
      </div>

      {subscription && (
        <div className={s.subDetails}>
          <Row label="Plan" value={subscription.plan} capitalize />
          <Row
            label="Status"
            value={subscription.status === 'trialing' ? 'Free Trial' : subscription.status}
            tone={
              subscription.status === 'active' ? 'good'
              : subscription.status === 'trialing' ? 'accent'
              : 'warn'
            }
            capitalize
          />
          {subscription.trial_end && subscription.status === 'trialing' && (
            <Row label="Trial ends" value={formatDate(subscription.trial_end)} />
          )}
          {subscription.current_period_end && (
            <Row
              label={subscription.cancel_at_period_end ? 'Access until' : 'Next billing date'}
              value={formatDate(subscription.current_period_end)}
            />
          )}
          {subscription.cancel_at_period_end && (
            <div className={s.cancelNote}>
              Your subscription will cancel at the end of the current period.
            </div>
          )}
        </div>
      )}

      {access.reason === 'exempt' && (
        <div className={s.exemptNote}>
          Your account has full Studyworks access at no cost. No subscription or
          payment is required.
        </div>
      )}

      <div className={s.formActions}>
        {subscription && <ManagePortalButton />}
        {!access.hasAccess && (
          <Button href="/subscribe" variant="primary" size="sm">
            Choose a plan
          </Button>
        )}
      </div>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────
// Small primitives
// ─────────────────────────────────────────────────────────────

function SectionHeader({ title, subtitle }) {
  return (
    <div className={s.sectionHead}>
      <h2 className={s.h2}>{title}</h2>
      {subtitle && <p className={s.sectionSub}>{subtitle}</p>}
    </div>
  );
}

// The test date a student studies for is set on Performance → Test
// dates & scores, where choosing it also re-paces an active plan. A
// date field here would change the profile without moving the plan.
function TestDateSummary({ isoDate }) {
  const day = isoDate ? String(isoDate).slice(0, 10) : null;
  return (
    <div className={s.field}>
      <span className={s.label}>SAT test date</span>
      <span className={s.staticValue}>
        {day ? formatDate(`${day}T12:00:00`) : 'Not set'}
      </span>
      <span>
        <ActionLink href="/performance?test=sat&tab=tests" variant="outline">
          Manage test dates &amp; scores
        </ActionLink>
      </span>
    </div>
  );
}

function Field({ label, name, help, ...inputProps }) {
  return (
    <label className={s.field}>
      {label && <span className={s.label}>{label}</span>}
      <input name={name} className={s.input} {...inputProps} />
      {help && <span className={s.help}>{help}</span>}
    </label>
  );
}

function FormStatus({ state, successText }) {
  if (!state) return null;
  if (state.ok) {
    return <span className={s.successMsg}>{successText}</span>;
  }
  return <span className={s.errorMsg}>{state.error}</span>;
}

function Row({ label, value, tone, capitalize }) {
  const valueCls = [
    s.rowValue,
    tone === 'good' ? s.toneGood : '',
    tone === 'accent' ? s.toneAccent : '',
    tone === 'warn' ? s.toneWarn : '',
    capitalize ? s.capitalize : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={s.row}>
      <span className={s.rowLabel}>{label}</span>
      <span className={valueCls}>{value}</span>
    </div>
  );
}
