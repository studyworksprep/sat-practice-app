// What sits under the tab bar while a tab loads. The header and tab bar
// stay put (they belong to the layout), so a click on a tab moves the
// highlight and shows this at once.

import sk from '@/lib/ui/PageSkeleton.module.css';
import s from '../StudentDetail.module.css';

export default function StudentTabLoading() {
  return (
    <div className={s.tabSkeleton} aria-busy="true" aria-live="polite">
      <span className={sk.srOnly}>Loading…</span>
      <div className={`${sk.shimmer} ${sk.card}`} />
      <div className={`${sk.shimmer} ${sk.card}`} />
    </div>
  );
}
