'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { minutesLabel } from './act-test-plan';
import { sectionLabel } from './act-taxonomy';
import { resumeActSession } from './act-session-clock-actions';
import s from '@/app/(student)/practice/test/act/attempt/[attemptId]/ActAttempt.module.css';

export function PausedActSection({ sessionId, pausedAt, section, position, remainingMs }: {
  sessionId: string;
  pausedAt: string;
  section: string | null;
  position: number;
  remainingMs: number | null;
}) {
  const [error, resume, pending] = useActionState(async () => {
    const result = await resumeActSession(sessionId, pausedAt);
    return result.error;
  }, '');

  return (
    <main className={s.shell}>
      <div className={s.card}>
        <div className={s.eyebrow}>ACT practice test</div>
        <h1 className={s.h1}>Section paused</h1>
        <p className={s.sub}>
          {section ? `${sectionLabel(section)} · ` : ''}Question {position + 1}
          {remainingMs === null ? ' · Untimed' : ` · ${minutesLabel(Math.ceil(remainingMs / 1000) * 1000)} remaining`}
        </p>
        {error && <p className={s.error} role="alert">{error}</p>}
        <form action={resume} className={s.actions}>
          <button type="submit" className={s.btnPrimary} disabled={pending}>
            {pending ? 'Resuming…' : 'Resume section'}
          </button>
          <Link href="/practice/tests?test=act" className={s.btnSecondary}>Back to practice tests</Link>
        </form>
      </div>
    </main>
  );
}
