// TintTile — the tinted stat tile used across the tutor and student
// surfaces (dashboard, roster, assignments): a soft palette wash, a
// colored top edge, an IconTile beside the label, a big value, and
// optionally a meter, a sub line and a "go" pill when the tile links.
//
//   <TintTile icon={RosterIcon} palette="navy" label="Students" value={12}
//             sub="3 active this week" meter={25} href="/tutor/roster" action="Roster" />
//
// Lay several out in <TintTileRow>, an auto-fit grid.

import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import { IconTile } from './IconTile';
import { ArrowIcon } from './ActionLink';
import s from './TintTile.module.css';

export type TintPalette =
  | 'navy' | 'violet' | 'success' | 'danger' | 'amber' | 'gold' | 'cyan'
  | 'slate' | 'math' | 'rw' | 'pink';

/** Accuracy → palette, on the reports' 80 / 50 cut points. */
export function accuracyPalette(pct: number | null | undefined, good = 80, ok = 50): TintPalette {
  if (pct == null) return 'slate';
  if (pct >= good) return 'success';
  if (pct >= ok) return 'amber';
  return 'danger';
}

export function TintTile({
  icon,
  palette = 'slate',
  label,
  value,
  sub = null,
  meter = null,
  emphasis = false,
  href = null,
  action = null,
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  palette?: TintPalette;
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  /** 0–100 fill for the meter bar; omitted → no meter. */
  meter?: number | null;
  /** Colors the value with the tile's tint (status, warnings). */
  emphasis?: boolean;
  href?: string | null;
  /** Pill text on a linked tile, e.g. "Roster". */
  action?: string | null;
}) {
  const body = (
    <>
      <span className={s.head}>
        <IconTile icon={icon} palette={palette} size="sm" />
        <span className={s.label}>{label}</span>
      </span>
      <span className={`${s.value} ${emphasis ? s.valueTint : ''}`}>{value}</span>
      {meter != null && (
        <span className={s.meter} aria-hidden="true">
          <span className={s.meterFill} style={{ width: `${meter <= 0 ? 0 : Math.max(Math.min(meter, 100), 3)}%` }} />
        </span>
      )}
      {(sub || (href && action)) && (
        <span className={s.foot}>
          {sub && <span className={s.sub}>{sub}</span>}
          {href && action && <span className={s.go}>{action}<ArrowIcon /></span>}
        </span>
      )}
    </>
  );
  const cls = `${s.tile} ${s[`tint_${palette}`] ?? ''} ${href ? s.link : ''}`;
  return href
    ? <Link href={href} prefetch={false} className={cls}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

/** "12 / 20" with the denominator muted. */
export function OfValue({ value, of }: { value: ReactNode; of: ReactNode }) {
  return <>{value}<span className={s.of}> / {of}</span></>;
}

export function TintTileRow({ children, min = 200 }: { children: ReactNode; min?: number }) {
  return (
    <div className={s.row} style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` }}>
      {children}
    </div>
  );
}

export type Tone = 'good' | 'ok' | 'warn' | 'bad' | 'neutral';
const TONE_PALETTE: Record<Tone, TintPalette> = {
  good: 'success', ok: 'amber', warn: 'danger', bad: 'danger', neutral: 'navy',
};

/** TintTile driven by the older good / ok / warn / neutral tone
 *  vocabulary many pages already compute. A toned tile colors its
 *  value; a neutral one uses `neutralPalette`. */
export function ToneTile({
  icon,
  label,
  value,
  sub = null,
  tone = 'neutral',
  neutralPalette = 'navy',
  meter = null,
  href = null,
  action = null,
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone | null;
  neutralPalette?: TintPalette;
  meter?: number | null;
  href?: string | null;
  action?: string | null;
}) {
  const t = tone ?? 'neutral';
  return (
    <TintTile
      icon={icon}
      palette={t === 'neutral' ? neutralPalette : TONE_PALETTE[t]}
      label={label}
      value={value}
      sub={sub}
      meter={meter}
      emphasis={t !== 'neutral'}
      href={href}
      action={action}
    />
  );
}
