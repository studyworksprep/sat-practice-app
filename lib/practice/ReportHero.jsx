// Shared hero block for the assignment + practice-session reports
// (AssignmentReport, GroupAssignmentReport, ReviewInteractive).
//
//   <ReportHero
//     primary={{ label, value, sub, tone, meter }}
//     tiles={[{ label, value, sub, tone, icon }]}
//   />
//
// The primary block is the headline (accuracy): a card tinted by its
// tone, with an accuracy meter. The tiles below are tinted the same
// way the tutor dashboard's tiles are (IconTile + colored top edge).
// On narrow viewports the tile grid collapses to two columns.

import { IconTile } from '@/lib/ui/IconTile';
import { AccuracyIcon } from '@/lib/ui/icons';
import s from './ReportHero.module.css';

const PALETTE_BY_TONE = { good: 'success', ok: 'amber', bad: 'danger', neutral: 'navy' };

/**
 * @typedef {'good' | 'ok' | 'bad' | 'neutral'} Tone
 *
 * @typedef {object} HeroPrimary
 * @property {string} label   — eyebrow over the headline number
 * @property {string} value   — headline number / text
 * @property {string} [sub]   — supporting line beneath
 * @property {Tone} [tone]    — tints the card (defaults to neutral)
 * @property {number|null} [meter] — 0–100 fill for the meter bar
 *
 * @typedef {object} HeroTile
 * @property {string} label
 * @property {string} value
 * @property {string} [sub]
 * @property {Tone} [tone]
 * @property {React.ComponentType<{ size?: number }>} [icon]
 *
 * @param {{ primary: HeroPrimary, tiles?: HeroTile[] }} props
 */
export function ReportHero({ primary, tiles = [] }) {
  const heroPalette = PALETTE_BY_TONE[primary.tone ?? 'neutral'] ?? 'navy';
  return (
    <div className={s.wrap}>
      <section className={`${s.hero} ${s[`tint_${heroPalette}`]}`}>
        <IconTile icon={AccuracyIcon} palette={heroPalette} size="lg" />
        <div className={s.heroBody}>
          <div className={s.heroLabel}>{primary.label}</div>
          <div className={s.heroValueRow}>
            <div className={s.heroValue}>{primary.value}</div>
            {primary.sub && <div className={s.heroSub}>{primary.sub}</div>}
          </div>
          {primary.meter != null && (
            <div className={s.heroMeter} aria-hidden="true">
              <span style={{ width: `${primary.meter === 0 ? 0 : Math.max(primary.meter, 2)}%` }} />
            </div>
          )}
        </div>
      </section>
      {tiles.length > 0 && (
        <section className={s.tiles}>
          {tiles.map((t, i) => {
            const palette = PALETTE_BY_TONE[t.tone ?? 'neutral'] ?? 'navy';
            return (
              <div key={t.label + i} className={`${s.tile} ${s[`tint_${palette}`]} ${t.tone && t.tone !== 'neutral' ? s.tileToned : ''}`}>
                <div className={s.tileHead}>
                  {t.icon && <IconTile icon={t.icon} palette={palette} size="sm" />}
                  <span className={s.tileLabel}>{t.label}</span>
                </div>
                <div className={s.tileValue}>{t.value}</div>
                {t.sub && <div className={s.tileSub}>{t.sub}</div>}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
