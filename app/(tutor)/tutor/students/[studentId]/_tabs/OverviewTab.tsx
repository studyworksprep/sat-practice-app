// Overview tab, in the order tutors use it: the five snapshot tiles,
// then recent work (assignments and the student's own practice, split
// into Ready to review and Open), since most visits end in a click into
// one; then skills at a glance (full breakdown behind a toggle). The
// side column holds the score trend (every official and practice
// score, not just the latest). Everything links through to its full tab.

import type { OverviewData } from '../_load/overview';
import { RecentWorkCard } from './RecentWorkCard';
import { ScoreTrendCard } from './ScoreTrendCard';
import { SkillsGlance } from './SkillsGlance';
import { SnapshotTiles } from './SnapshotTiles';
import s from '../StudentDetail.module.css';

export function OverviewTab({ d }: { d: OverviewData }) {
  return (
    <>
      <SnapshotTiles d={d} />
      <div className={s.contentGrid}>
        <div className={s.colMain}>
          <RecentWorkCard d={d} />
          <SkillsGlance d={d} />
        </div>
        <aside className={s.colSide}>
          <ScoreTrendCard d={d} />
        </aside>
      </div>
    </>
  );
}
