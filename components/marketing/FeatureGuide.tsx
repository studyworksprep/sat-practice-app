// The long-form feature list under each persona slideshow
// (/features/students, /features/teachers, /features/tutor-managers).
// The slideshow stays the quick overview; this is the reference: every
// feature, what it does, why it's built that way, and the studies
// behind it. Content lives in lib/marketing/feature-research.ts.
//
// Server component, static markup: no client JS, so the whole list is
// in the HTML for readers and search engines.

import { citedSources, sources, type FeatureGuideContent } from '@/lib/marketing/feature-research';
import styles from './FeatureGuide.module.css';

export default function FeatureGuide({ guide }: { guide: FeatureGuideContent }) {
  const refs = citedSources(guide);

  return (
    <section id={guide.id} className={styles.guide} aria-labelledby={`${guide.id}-title`}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Feature guide</p>
          <h2 id={`${guide.id}-title`} className={styles.title}>{guide.title}</h2>
          <p className={styles.intro}>{guide.intro}</p>
          <nav className={styles.toc} aria-label="Feature groups">
            {guide.groups.map((g) => (
              <a key={g.label} href={`#${slug(g.label)}`} className={styles.tocLink}>{g.label}</a>
            ))}
            <a href={`#${guide.id}-sources`} className={styles.tocLink}>Sources</a>
          </nav>
        </header>

        {guide.groups.map((group) => (
          <section key={group.label} id={slug(group.label)} className={styles.group}>
            <h3 className={styles.groupLabel}>{group.label}</h3>
            <div className={styles.grid}>
              {group.features.map((f) => (
                <article key={f.title} className={styles.card}>
                  <h4 className={styles.cardTitle}>{f.title}</h4>
                  <p className={styles.what}>{f.what}</p>
                  <div className={styles.why}>
                    <p className={styles.whyLabel}>Why it’s here</p>
                    <p className={styles.whyText}>{f.why}</p>
                    <p className={styles.cites}>
                      {f.sources.map((id) => (
                        <a
                          key={id}
                          href={`#${guide.id}-src-${id}`}
                          className={styles.cite}
                          title={sources[id].full}
                        >
                          {sources[id].short}
                        </a>
                      ))}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}

        <section className={styles.group}>
          <h3 className={styles.groupLabel}>{guide.extrasTitle}</h3>
          <ul className={styles.extras}>
            {guide.extras.map((x) => (
              <li key={x.title} className={styles.extra}>
                <strong>{x.title}.</strong> {x.desc}
              </li>
            ))}
          </ul>
        </section>

        <section id={`${guide.id}-sources`} className={styles.sources}>
          <h3 className={styles.groupLabel}>Sources</h3>
          <ol className={styles.sourceList}>
            {refs.map(({ id, source }) => (
              <li key={id} id={`${guide.id}-src-${id}`} className={styles.sourceItem}>
                {source.full}{' '}
                <a href={source.url} target="_blank" rel="noopener noreferrer" className={styles.sourceLink}>
                  {source.url.replace('https://', '')}
                </a>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </section>
  );
}

function slug(label: string): string {
  return `features-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`;
}
