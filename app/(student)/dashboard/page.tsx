// Student dashboard: the page a student lands on after signing in.
//
// It answers one question first, "what should I do now?", with a single
// primary action (NextUpCard), then lists the rest of the open work and
// the ways to practise unprompted. Where the student stands (score) and
// what they just finished (recent results) sit beside that.
//
// Loading: the primary action and to-do list are awaited (load-home.ts).
// The score and recent results are started at the same moment but not
// awaited: each streams in behind its own Suspense boundary
// (load-sections.ts), so a slow report query never delays the Start
// button.

import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { storedTestType } from '@/lib/practice/test-type-server';
import type { DashboardScore } from '@/lib/practice/dashboard-score';
import { HelpNudge } from '../help/HelpNudge';
import { loadDashboardHome } from './load-home';
import { failSoft, loadDashboardScore, loadRecentResults } from './load-sections';
import { NextUpCard } from './NextUpCard';
import { QuickStarts } from './QuickStarts';
import { RecentResults, type FinishedEntry } from './RecentResults';
import { ScoreCard } from './ScoreCard';
import { TodoCard } from './TodoCard';
import s from './Dashboard.module.css';

export const dynamic = 'force-dynamic';

export default async function StudentDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, profile, supabase } = await requireUser();

  // Same role gate the layout already runs — keep it here too so
  // direct page hits are guarded if the layout ever stops gating.
  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  // A failed task Start / Mark-done lands back here with ?error=.
  const sp = await searchParams;
  const taskError = typeof sp?.error === 'string' && sp.error ? sp.error : null;

  // Snapshot "now" once so everything below derives from one reference.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();

  // Started now, awaited by the cards that show them.
  const section = { supabase, userId: user.id, testMode: profile.testMode };
  const score = failSoft('score', storedTestType().then((test) => loadDashboardScore(section, test)));
  const results = failSoft('recent-results', loadRecentResults(section));

  const home = await loadDashboardHome({
    ...section,
    isDemo: profile.is_demo === true,
    nowMs,
  });
  const showTodo = Boolean(home.plan) || home.tutored;

  return (
    <main className={s.main}>
      <HelpNudge accountCreatedAt={profile.created_at} />
      {taskError && (
        <p role="alert" className={s.errorNote}>
          {taskError}
        </p>
      )}
      <NextUpCard
        firstName={profile.first_name ?? null}
        primary={home.agenda.primary}
        today={home.today}
        plan={home.plan}
        tutored={home.tutored}
        tutorName={home.tutorName}
        justFinished={home.justFinished}
        reviewDue={home.reviewDue}
        testDate={home.testDate}
        streak={home.streak}
      />
      <div className={s.grid}>
        <div className={s.workColumn}>
          {showTodo && (
            <TodoCard
              agenda={home.agenda}
              today={home.today}
              hasPlan={Boolean(home.plan)}
              tutored={home.tutored}
              wasAutoRepaced={home.plan?.autoRepaced ?? false}
            />
          )}
          <QuickStarts resume={home.resume} reviewDue={home.reviewDue} />
        </div>
        <div className={s.workColumn}>
          <Suspense fallback={<CardPlaceholder label="Loading your score" />}>
            <ScoreSection score={score} />
          </Suspense>
          <Suspense fallback={<CardPlaceholder label="Loading recent results" tall />}>
            <ResultsSection results={results} />
          </Suspense>
        </div>
      </div>
    </main>
  );
}

async function ScoreSection({ score }: { score: Promise<DashboardScore | null> }) {
  const loaded = await score;
  return loaded ? <ScoreCard score={loaded} /> : null;
}

async function ResultsSection({ results }: { results: Promise<FinishedEntry[] | null> }) {
  const loaded = await results;
  return loaded ? <RecentResults entries={loaded} /> : null;
}

/** Holds a streamed card's place so the column does not jump when it
 *  arrives. */
function CardPlaceholder({ label, tall = false }: { label: string; tall?: boolean }) {
  return (
    <div className={`${s.card} ${s.placeholder} ${tall ? s.placeholderTall : ''}`} aria-busy="true">
      <span className={s.srOnly}>{label}…</span>
    </div>
  );
}
