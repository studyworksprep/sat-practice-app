// Tutor → Assignments toolbar. Search + sort + pagination
// drive the page via URL search params, so the page stays
// server-rendered and the URL is shareable / bookmarkable. The
// island handles three concerns:
//   1. Debounced search input — pushes ?q=… on type, 250ms idle.
//   2. Sort dropdown — pushes ?sort=… on change.
//   3. Pager — Prev / Next push ?page=…. It sits above the cards and
//      again below them (Pager, exported for the page).
//
// Navigation runs in the list shell's transition (ListControls.tsx):
// the list dims and the pager reads "Loading…" right away, and the
// shell brings the list's top into view once the new page arrives —
// not before, which used to jump to the section and then sit still.
//
// Each list keeps its own search, sort and page in the URL.
//
// The pure filter / sort / paginate helpers the server page also
// uses live in ./helpers.ts — kept out of this file because once
// a module is marked 'use client', every export becomes a client
// reference and the server can no longer invoke them as plain JS
// functions.

'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SearchIcon } from '@/lib/ui/icons';
import { PAGE_SIZE } from './helpers';
import { useListShell } from './ListControls';
import s from './AssignmentsToolbar.module.css';

const SORT_OPTIONS = [
  { value: 'newest',         label: 'Newest first' },
  { value: 'oldest',         label: 'Oldest first' },
  { value: 'due-soonest',    label: 'Due soonest' },
  { value: 'due-latest',     label: 'Due latest' },
  { value: 'least-progress', label: 'Least progress' },
  { value: 'most-progress',  label: 'Most progress' },
  { value: 'title',          label: 'Title (A–Z)' },
];

type Updates = Record<string, string | number | null | undefined>;

/** URL updates for one list's keys, in the list shell's transition. */
function usePushParams(section: string, pageKey: string) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const shell = useListShell();
  const [ownPending, startOwn] = useTransition();
  const startNav = shell?.startNav ?? startOwn;
  const pending = shell?.navPending ?? ownPending;

  function push(updates: Updates, { resetPage = true } = {}) {
    const next = new URLSearchParams(searchParams.toString());
    next.set('section', section);
    for (const [k, v] of Object.entries(updates)) {
      if (v == null || v === '') next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage) next.delete(pageKey);
    const qs = next.toString();
    startNav(() => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  }
  return { push, pending };
}

interface PagerProps {
  section: string;
  pageKey: string;
  page: number;
  totalPages: number;
  totalCount: number;
  visibleCount: number;
}

export function Pager({ section, pageKey, page, totalPages, totalCount, visibleCount }: PagerProps) {
  const { push, pending } = usePushParams(section, pageKey);
  // The page the tutor just asked for, shown while it loads.
  const [target, setTarget] = useState<number | null>(null);
  if (!pending && target != null) setTarget(null);

  if (totalPages <= 1) return null;
  const startIdx = (page - 1) * PAGE_SIZE + 1;
  const endIdx = startIdx + visibleCount - 1;

  function goToPage(next: number) {
    if (next < 1 || next > totalPages || pending) return;
    setTarget(next);
    push({ [pageKey]: next === 1 ? null : next }, { resetPage: false });
  }

  return (
    <div className={s.pagerRow}>
      <span className={s.pagerInfo}>
        Showing {visibleCount === 0 ? 0 : `${startIdx}–${endIdx}`} of {totalCount}
      </span>
      <div className={s.pagerButtons}>
        <button type="button" onClick={() => goToPage(page - 1)} disabled={page <= 1 || pending}
          className={s.pagerBtn} aria-label="Previous page">
          ← Prev
        </button>
        <span className={s.pagerPage} aria-live="polite">
          {pending && target != null
            ? <><span className={s.spinner} aria-hidden="true" />Loading page {target}…</>
            : `Page ${page} of ${totalPages}`}
        </span>
        <button type="button" onClick={() => goToPage(page + 1)} disabled={page >= totalPages || pending}
          className={s.pagerBtn} aria-label="Next page">
          Next →
        </button>
      </div>
    </div>
  );
}

export function AssignmentsToolbar({
  section,
  qKey,
  sortKey,
  pageKey,
  initialQ,
  initialSort,
  page,
  totalPages,
  totalCount,
  visibleCount,
}: PagerProps & { qKey: string; sortKey: string; initialQ: string; initialSort: string }) {
  const { push } = usePushParams(section, pageKey);

  // Local state keeps the input snappy; debounce pushes to the URL.
  const [q, setQ] = useState(initialQ ?? '');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  // Sync local state if the URL changes externally (back/forward).
  // The setState-in-effect pattern is intentional here — initialQ
  // is a prop derived from search params, and when the user hits
  // back/forward we want the input to reflect the new URL value.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setQ(initialQ ?? ''); }, [initialQ]);

  function onQChange(e: ChangeEvent<HTMLInputElement>) {
    const value = e.target.value;
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      push({ [qKey]: value });
    }, 250);
  }

  return (
    <div className={s.toolbar}>
      <div className={s.controlsRow}>
        <label className={s.searchLabel}>
          <span className={s.srOnly}>Search by student name</span>
          <span className={s.searchIcon} aria-hidden="true"><SearchIcon size={16} /></span>
          <input
            type="search"
            value={q}
            onChange={onQChange}
            placeholder="Search by student name…"
            className={s.search}
            autoComplete="off"
          />
        </label>

        <label className={s.sortLabel}>
          <span className={s.srOnly}>Sort by</span>
          <select
            value={initialSort ?? 'newest'}
            onChange={(e) => push({ [sortKey]: e.target.value })}
            className={s.sortSelect}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>
      </div>

      <Pager section={section} pageKey={pageKey} page={page} totalPages={totalPages}
        totalCount={totalCount} visibleCount={visibleCount} />
    </div>
  );
}
