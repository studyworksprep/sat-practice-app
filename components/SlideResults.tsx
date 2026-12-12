'use client';

// Results slide for the persona feature decks. Shows the headline
// SAT results figures (lib/marketing/results.ts) as stat tiles, a few
// supporting points, the source note, and a link to the full Results
// page on www.studyworksprep.com.
//
// Laid out for the compact banner (Dec 2026): title and points on the
// left, a 2×2 grid of stat tiles with the source note on the right.
// Shares FeatureSlideshow's slide frame and styles.

import type { ReactNode } from 'react';
import { SlideFrame, slideStyles as s } from '@/components/FeatureSlideshow';
import {
  headlineResultsStats,
  resultsPageUrl,
  resultsSourceNote,
  type ResultsStat,
} from '@/lib/marketing/results';
import styles from './SlideResults.module.css';

type SlideResultsProps = {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  stats?: ResultsStat[];
  points?: ReactNode[];
};

export function SlideResults({
  eyebrow = 'Studyworks results',
  title,
  subtitle,
  stats = headlineResultsStats,
  points = [],
}: SlideResultsProps) {
  return (
    <SlideFrame>
      <div className={s.text}>
        <p className={s.eyebrow}>{eyebrow}</p>
        <h2 className={s.h2}>{title}</h2>
        {subtitle && <p className={s.body}>{subtitle}</p>}
        {points.length > 0 && (
          <ul className={styles.points}>
            {points.map((point, i) => (
              <li key={i} className={styles.point}>
                <span aria-hidden="true" className={styles.bullet} />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={styles.right}>
        <dl className={styles.stats}>
          {stats.map(({ value, label }) => (
            <div key={label} className={styles.stat}>
              {/* dt before dd for screen readers; value on top visually. */}
              <dt className={styles.statLabel}>{label}</dt>
              <dd className={styles.statValue}>{value}</dd>
            </div>
          ))}
        </dl>
        <div className={styles.footer}>
          <p className={styles.note}>{resultsSourceNote}</p>
          <a href={resultsPageUrl} target="_blank" rel="noopener noreferrer" className={styles.link}>
            See the full results →
          </a>
        </div>
      </div>
    </SlideFrame>
  );
}
