// Links that act: shared button-shaped link styles (survey 2026-12).
//
// Plain colored text links ("Roster →", "View progress →") read as
// body copy and made pages look flat. Three shapes replace them:
//
//   pill     — card-header links ("All statistics", "Roster")
//   outline  — row actions in lists ("View progress", "Review work")
//   BackLink — the "← Roster" breadcrumb above a page title
//
// Inline links inside a sentence stay text links. Use actionLinkClass()
// when another link component (e.g. ReportLink) renders the <a>.

import Link from 'next/link';
import type { ReactNode } from 'react';
import s from './ActionLink.module.css';

export type ActionLinkVariant = 'pill' | 'outline';

export function actionLinkClass(variant: ActionLinkVariant = 'pill', extra?: string): string {
  return [s.base, s[variant], extra].filter(Boolean).join(' ');
}

export function ArrowIcon() {
  return (
    <svg className={s.icon} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg className={s.icon} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ActionLink({
  href,
  variant = 'pill',
  prefetch,
  className,
  children,
}: {
  href: string;
  variant?: ActionLinkVariant;
  prefetch?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} prefetch={prefetch} className={actionLinkClass(variant, className)}>
      {children}
      <ArrowIcon />
    </Link>
  );
}

export function BackLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={[s.back, className].filter(Boolean).join(' ')}>
      <ChevronLeftIcon />
      {children}
    </Link>
  );
}
