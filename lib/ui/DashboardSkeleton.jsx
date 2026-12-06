// Dashboard-shaped Suspense fallback. Mirrors the student
// dashboard's stack — the primary-action card, then two columns: the
// to-do list and practice shortcuts on the left, the score and recent
// results on the right — so the load-in handoff matches the real
// dashboard instead of the generic PageSkeleton's eyebrow + stats +
// cards.
//
// This is what shows while (student)/dashboard/page.tsx awaits the
// reads behind the primary action. Matching the shape closely is what
// makes that wait feel like loading rather than nothing happening.

import s from './DashboardSkeleton.module.css';

export function DashboardSkeleton() {
  return (
    <main className={s.main} aria-busy="true" aria-live="polite">
      <span className={s.srOnly}>Loading dashboard…</span>

      <div className={`${s.shimmer} ${s.banner}`}>
        <div className={s.bannerText}>
          <div className={`${s.shimmer} ${s.bannerEyebrow}`} />
          <div className={`${s.shimmer} ${s.bannerH1}`} />
          <div className={s.bannerChips}>
            <div className={`${s.shimmer} ${s.chip}`} />
            <div className={`${s.shimmer} ${s.chip}`} />
          </div>
        </div>
        <div className={s.bannerActions}>
          <div className={`${s.shimmer} ${s.cta}`} />
          <div className={`${s.shimmer} ${s.cta}`} />
        </div>
      </div>

      <div className={s.boxGrid}>
        <div className={s.column}>
          <div className={`${s.shimmer} ${s.tasksBox}`} />
          <div className={`${s.shimmer} ${s.practiceBox}`} />
        </div>
        <div className={s.column}>
          <div className={`${s.shimmer} ${s.scoreBox}`} />
          <div className={`${s.shimmer} ${s.resultsBox}`} />
        </div>
      </div>
    </main>
  );
}
