'use client';

// The parts of the student shell that depend on which tab is open: the
// tab bar's selected tab, and the header buttons (Sign in as returns to
// the tab it was started from; Settings shows as current on its page).
// The layout does not re-render between tabs, so these read the
// pathname on the client.

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ActAsButton } from '@/lib/act-as/ActAsButton';
import { PROFILE_TABS, profileHref, sectionFromPath } from '@/lib/tutor/student-page-paths';
import s from '../StudentDetail.module.css';

export function ProfileTabs({ studentId }: { studentId: string }) {
  const pathname = usePathname();
  const active = sectionFromPath(studentId, pathname);
  const navRef = useRef<HTMLElement>(null);

  // On a phone the bar scrolls sideways: keep the selected tab in view.
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    const left = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    nav.scrollTo({ left: Math.max(0, left) });
  }, [active]);

  return (
    <nav ref={navRef} className={s.tabs} aria-label="Student sections">
      {PROFILE_TABS.map((t) => (
        <Link
          key={t.id}
          href={profileHref(studentId, t.id)}
          className={s.tab}
          aria-current={t.id === active ? 'page' : undefined}
          scroll={false}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function HeaderActions({ studentId, firstName, mayActAs }: {
  studentId: string;
  firstName: string;
  mayActAs: boolean;
}) {
  const pathname = usePathname();
  const onSettings = sectionFromPath(studentId, pathname) === 'settings';
  return (
    <>
      {mayActAs && (
        <ActAsButton
          targetId={studentId}
          label={`Sign in as ${firstName}`}
          returnTo={pathname}
          className={s.headerBtn}
        />
      )}
      <Link
        href={profileHref(studentId, 'settings')}
        className={s.headerBtn}
        aria-current={onSettings ? 'page' : undefined}
        scroll={false}
      >
        Settings
      </Link>
      <Link href={`/tutor/assignments/new?student=${studentId}`} className={s.headerBtnPrimary}>Assign work</Link>
    </>
  );
}
