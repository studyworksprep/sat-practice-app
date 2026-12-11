'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import styles from './FeatureSlideshow.module.css';

// Marketing slideshow chrome. Used by /features/students,
// /features/teachers, /features/tutor-managers via slide arrays
// they pass into <FeatureSlideshow slides={...}/>. The slide-type
// helpers (SlideHero, SlideScreenshot, SlidePricing, etc.) export
// out of this file so the per-persona pages stay declarative.
//
// Visual language is the next-tree design system (navy + gold,
// Playfair display headlines on Inter body). The pages live in
// the legacy app/* tree but app/features/layout.js imports the
// next-tree tokens and wraps in data-tree="next" so the var(...)
// references below resolve to the same palette as /next.

const NAVY = 'var(--color-navy-900)';
const GOLD = 'var(--color-gold-600)';
const FG1 = 'var(--fg1)';
const FG2 = 'var(--fg2)';
const FG3 = 'var(--fg3)';
const BORDER = 'var(--border)';
const BG_TINT = 'var(--bg-tint)';
const BG_PAPER = 'var(--bg-white)';

const FONT_SERIF = 'var(--font-serif)';
const FONT_SANS = 'var(--font-sans)';

export const panelStyle = {
  background: 'var(--color-white)',
  border: `1px solid ${BORDER}`,
  borderRadius: 16,
  padding: '32px 36px',
  boxShadow: 'var(--shadow-md)',
  maxWidth: 780,
  margin: '0 auto',
  width: '100%',
  fontFamily: FONT_SANS,
};

const ctaButtonStyle = (variant = 'primary') => {
  if (variant === 'primary') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 8,
      padding: '12px 28px',
      fontSize: 14,
      fontWeight: 700,
      letterSpacing: '0.01em',
      background: NAVY,
      color: 'var(--color-white)',
      border: `1px solid ${NAVY}`,
      borderRadius: 8,
      textDecoration: 'none',
      cursor: 'pointer',
      transition: 'background var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std)',
    };
  }
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '10px 18px',
    fontSize: 13,
    fontWeight: 600,
    color: NAVY,
    background: 'transparent',
    border: `1px solid ${BORDER}`,
    borderRadius: 8,
    textDecoration: 'none',
    cursor: 'pointer',
  };
};

// Same wordmark used in app/next/HomeClient.jsx and
// lib/ui/AppNav.jsx — duplicated here so the marketing chrome
// loads as a static SVG (no shared component import / runtime
// resolution) and the brand reads identically across surfaces.
function Wordmark({ height = 28 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 729 174"
      height={height}
      width={(height * 729) / 174}
      role="img"
      aria-label="Studyworks"
    >
      <g transform="translate(68, 94)">
        <g fill="var(--color-navy-900)">
          <g>
            <rect x="-8" y="-66" width="16" height="16" rx="2.5" />
            <rect x="-8" y="50" width="16" height="16" rx="2.5" />
            <rect x="-66" y="-8" width="16" height="16" rx="2.5" />
            <rect x="50" y="-8" width="16" height="16" rx="2.5" />
          </g>
          <g transform="rotate(45)">
            <rect x="-8" y="-66" width="16" height="16" rx="2.5" />
            <rect x="-8" y="50" width="16" height="16" rx="2.5" />
            <rect x="-66" y="-8" width="16" height="16" rx="2.5" />
            <rect x="50" y="-8" width="16" height="16" rx="2.5" />
          </g>
          <circle r="50" />
        </g>
        <circle r="16" fill="var(--color-white)" />
      </g>
      <g transform="translate(124, 36) rotate(22)">
        <g fill="var(--color-gold-wordmark)">
          <g>
            <rect x="-5" y="-38" width="10" height="10" rx="1.8" />
            <rect x="-5" y="28" width="10" height="10" rx="1.8" />
            <rect x="-38" y="-5" width="10" height="10" rx="1.8" />
            <rect x="28" y="-5" width="10" height="10" rx="1.8" />
          </g>
          <g transform="rotate(45)">
            <rect x="-5" y="-38" width="10" height="10" rx="1.8" />
            <rect x="-5" y="28" width="10" height="10" rx="1.8" />
            <rect x="-38" y="-5" width="10" height="10" rx="1.8" />
            <rect x="28" y="-5" width="10" height="10" rx="1.8" />
          </g>
          <circle r="28" />
        </g>
        <circle r="9" fill="var(--color-white)" />
      </g>
      <text
        x="170"
        y="124"
        fontFamily="'Playfair Display', Georgia, serif"
        fontWeight="700"
        fontSize="86"
        letterSpacing="-1.3"
        fill="var(--color-navy-900)"
      >
        Study<tspan fill="var(--color-gold-wordmark)">works</tspan>
      </text>
    </svg>
  );
}

// Compact banner (Dec 2026). The deck used to fill the viewport, so
// most visitors never scrolled to the feature guide below it. It is
// now a fixed-height banner (components/FeatureSlideshow.module.css):
// every slide lays out text left, screenshot or cards right, and the
// controls sit underneath. Pricing is no longer a slide; decks render
// it below the guide with <PricingSection>.
//
// guideHref / pricingHref: in-page anchors for the feature guide and
// the pricing section; when set, the top bar and the controls link to
// them.
export default function FeatureSlideshow({ slides, guideHref, pricingHref }) {
  const [current, setCurrent] = useState(0);
  const [direction, setDirection] = useState(1);
  const total = slides.length;

  const go = useCallback((idx) => {
    if (idx === current || idx < 0 || idx >= total) return;
    setDirection(idx > current ? 1 : -1);
    setCurrent(idx);
  }, [current, total]);

  const next = useCallback(() => { if (current < total - 1) go(current + 1); }, [current, total, go]);
  const prev = useCallback(() => { if (current > 0) go(current - 1); }, [current, go]);

  useEffect(() => {
    const onKey = (e) => {
      // Left/right only, and not while typing: up/down keep scrolling
      // the page, which continues into the feature guide.
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev]);

  // Swipe on the banner only, so swiping elsewhere on the page (the
  // guide) never changes slides.
  const touchX = useRef(0);
  const onTouchStart = (e) => { touchX.current = e.touches?.[0]?.clientX ?? 0; };
  const onTouchEnd = (e) => {
    const diff = touchX.current - (e.changedTouches?.[0]?.clientX ?? 0);
    if (Math.abs(diff) > 50) { diff > 0 ? next() : prev(); }
  };

  const slide = slides[current];

  return (
    <div className={styles.root}>
      <div className={styles.topbar}>
        <a href="/" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
          <Wordmark height={28} />
        </a>
        <div className={styles.topLinks}>
          {guideHref && <a href={guideHref} className={`${styles.topLink} ${styles.hideNarrow}`}>All features</a>}
          {pricingHref && <a href={pricingHref} className={styles.topLink}>Pricing</a>}
          <a href="/" className={`${styles.topLink} ${styles.hideNarrow}`}>Home</a>
          <a href="/" className={styles.cta}>Get Started</a>
        </div>
      </div>

      <section className={styles.banner} aria-roledescription="carousel" aria-label="Feature tour">
        <div className={styles.stage} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <SlideContext.Provider value={{ next, prev, go, direction }}>
            <div key={current} style={{ height: '100%' }} aria-live="polite">
              {typeof slide.content === 'function' ? slide.content({ next, prev, go }) : slide.content}
            </div>
          </SlideContext.Provider>
        </div>

        <div className={styles.controls}>
          <button type="button" onClick={prev} disabled={current === 0} className={styles.arrow} aria-label="Previous slide">
            <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
          </button>
          <div className={styles.dots}>
            {slides.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => go(i)}
                aria-label={`Slide ${i + 1}`}
                aria-current={i === current ? 'true' : undefined}
                className={`${styles.dot} ${i === current ? styles.dotActive : ''}`}
              />
            ))}
          </div>
          <button type="button" onClick={next} disabled={current === total - 1} className={styles.arrow} aria-label="Next slide">
            <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
          </button>
          <span className={styles.count}>{current + 1} / {total}</span>
          {guideHref && (
            <a href={guideHref} className={styles.guideLink}>Every feature &amp; the research behind it ↓</a>
          )}
        </div>
      </section>
    </div>
  );
}

// Lets a slide know which way the deck moved, for its entrance.
const SlideContext = createContext({ direction: 1 });

function SlideFrame({ children, className = '' }) {
  const { direction } = useContext(SlideContext);
  return (
    <div className={`${styles.slide} ${direction < 0 ? styles.slideBack : ''} ${className}`}>
      {children}
    </div>
  );
}

// Pricing sits below the feature guide now, in the panel style it
// always had (SlidePricing / SlideTieredPricing render as panels).
export function PricingSection({ id = 'pricing', children }) {
  return (
    <section id={id} className={styles.pricing}>
      {children}
    </section>
  );
}

/* ─── Slide building blocks ─── */

// Eyebrow — small uppercase label used at the top of titled
// slides (Pricing, Team Pricing, etc.). Pulls the next-tree
// eyebrow tokens so the marketing tour matches the in-app eyebrow
// styling on dashboards and reports.
export function Eyebrow({ children, color = GOLD }) {
  return (
    <div
      style={{
        fontSize: 'var(--eyebrow-size, 11px)',
        fontWeight: 'var(--eyebrow-weight, 700)',
        textTransform: 'uppercase',
        letterSpacing: 'var(--eyebrow-tracking, 0.08em)',
        color,
        marginBottom: 8,
      }}
    >
      {children}
    </div>
  );
}

export const headlineStyle = {
  fontFamily: FONT_SERIF,
  fontWeight: 700,
  letterSpacing: '-0.015em',
  color: NAVY,
  lineHeight: 1.1,
};

// Hero: headline + subtitle + "next" button on the left, and an
// optional screenshot on the right.
export function SlideHero({ title, subtitle, ctaText, onCtaClick, next, image, imageAlt = '' }) {
  const handleCta = onCtaClick === 'next' && next ? (e) => { e.preventDefault(); next(); } : undefined;
  return (
    <SlideFrame>
      <div className={styles.text}>
        <h1 className={styles.h1}>{title}</h1>
        <p className={styles.body}>{subtitle}</p>
        {ctaText && handleCta && (
          <button type="button" onClick={handleCta} className={styles.heroCta}>
            {ctaText}
            <svg viewBox="0 0 20 20" width="16" height="16"><path fill="currentColor" d="M7.3 14.7a1 1 0 010-1.4L10.6 10 7.3 6.7a1 1 0 011.4-1.4l4 4a1 1 0 010 1.4l-4 4a1 1 0 01-1.4 0z"/></svg>
          </button>
        )}
      </div>
      {image && <ScreenshotFrame src={image} alt={imageAlt} />}
    </SlideFrame>
  );
}

// Feature cards: label, title and subtitle on the left; up to four
// compact cards in a 2×2 grid on the right.
export function SlideFeatures({ label, title, subtitle, features }) {
  return (
    <SlideFrame>
      <div className={styles.text}>
        {label && <p className={styles.eyebrow}>{label}</p>}
        <h2 className={styles.h2}>{title}</h2>
        {subtitle && <p className={styles.body}>{subtitle}</p>}
      </div>
      <div className={styles.cardGrid}>
        {features.map((f, i) => (
          <div key={i} className={styles.card}>
            <div className={styles.cardIcon}>{f.icon}</div>
            <div>
              <p className={styles.cardTitle}>{f.title}</p>
              <p className={styles.cardDesc}>{f.desc}</p>
            </div>
          </div>
        ))}
      </div>
    </SlideFrame>
  );
}

// Screenshot: title and description on the left, the image on the
// right. The frame crops from the top-left (object-fit: cover), so a
// tall page capture shows its top rather than shrinking to a sliver.
export function SlideScreenshot({ src, alt, title, description }) {
  return (
    <SlideFrame>
      <div className={styles.text}>
        {title && <h2 className={styles.h2}>{title}</h2>}
        {description && <p className={styles.body}>{description}</p>}
      </div>
      <ScreenshotFrame src={src} alt={alt} />
    </SlideFrame>
  );
}

function ScreenshotFrame({ src, alt }) {
  const [visible, setVisible] = useState(true);
  if (!visible) return <div />;
  return (
    <div className={styles.media}>
      <img src={src} alt={alt} onError={() => setVisible(false)} />
    </div>
  );
}

// Shared pieces for slides defined outside this file (SlideResults).
export { SlideFrame, styles as slideStyles };

export function SlidePricing({ price, period, items, ctaHref, ctaText, note }) {
  return (
    <div style={panelStyle}>
      <div style={{ textAlign: 'center' }}>
        <Eyebrow>Pricing</Eyebrow>
        <h2 style={{ ...headlineStyle, fontSize: 28, margin: '0 0 22px' }}>One plan. Full access.</h2>
        <div
          style={{
            display: 'inline-block',
            padding: '32px 40px',
            border: `1px solid ${BORDER}`,
            borderRadius: 16,
            background: BG_PAPER,
            boxShadow: 'var(--shadow-sm)',
            minWidth: 320,
          }}
        >
          <div style={{ fontSize: 56, fontWeight: 800, color: NAVY, lineHeight: 1, fontFamily: FONT_SERIF }}>{price}</div>
          <div style={{ fontSize: 13, color: FG3, marginTop: 6, letterSpacing: '0.01em' }}>{period}</div>
          <ul style={{ listStyle: 'none', padding: 0, margin: '20px 0 22px', textAlign: 'left', display: 'grid', gap: 6 }}>
            {items.map((item, i) => (
              <li key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, color: FG1 }}>
                <CheckIcon />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <a
            href={ctaHref || '/'}
            style={{
              ...ctaButtonStyle('primary'),
              width: '100%',
              justifyContent: 'center',
              padding: '12px 24px',
              fontSize: 14,
            }}
          >
            {ctaText || 'Get Started'}
          </a>
        </div>
        {note && <PricingNote note={note} />}
      </div>
    </div>
  );
}

// Tiered version — used by decks where the per-seat price varies
// with team size. Three tier cards in a 3-column grid (the middle
// one is highlighted), shared feature bullet list underneath, and
// an optional note block (e.g. enterprise contact callout).
//
// Each tier in the `tiers` array is:
//   { name, range, price, period, savings?, highlight? }
// `highlight: true` draws the navy border + "Most popular" ribbon.
export function SlideTieredPricing({
  title = 'Team pricing',
  subtitle,
  tiers,
  items,
  ctaHref,
  ctaText,
  note,
}) {
  return (
    <div style={{ ...panelStyle, maxWidth: 900, padding: '28px 32px' }}>
      <div style={{ textAlign: 'center' }}>
        <Eyebrow>Pricing</Eyebrow>
        <h2 style={{ ...headlineStyle, fontSize: 26, margin: '0 0 6px' }}>{title}</h2>
        {subtitle && (
          <p style={{ fontSize: 14, color: FG2, margin: '0 auto', maxWidth: 580, lineHeight: 1.5 }}>{subtitle}</p>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${tiers.length}, minmax(0, 1fr))`,
            gap: 14,
            margin: '22px 0 8px',
          }}
        >
          {tiers.map((tier, i) => (
            <div
              key={i}
              style={{
                position: 'relative',
                padding: '22px 14px 18px',
                border: tier.highlight ? `2px solid ${NAVY}` : `1px solid ${BORDER}`,
                borderRadius: 14,
                background: tier.highlight ? 'var(--color-app-primary-soft)' : BG_TINT,
                textAlign: 'center',
              }}
            >
              {tier.highlight && (
                <div
                  style={{
                    position: 'absolute',
                    top: -10,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    background: NAVY,
                    color: 'var(--color-white)',
                    fontSize: 10,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em',
                    padding: '3px 10px',
                    borderRadius: 999,
                    whiteSpace: 'nowrap',
                  }}
                >
                  Most popular
                </div>
              )}
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: NAVY }}>
                {tier.name}
              </div>
              <div style={{ fontSize: 11, color: FG3, marginTop: 3, minHeight: 16 }}>{tier.range}</div>
              <div style={{ fontSize: 32, fontWeight: 800, color: NAVY, marginTop: 12, lineHeight: 1, fontFamily: FONT_SERIF }}>
                {tier.price}
              </div>
              <div style={{ fontSize: 11, color: FG3, marginTop: 4 }}>{tier.period}</div>
              <div style={{ fontSize: 11, color: 'var(--color-success)', fontWeight: 700, marginTop: 8, minHeight: 14 }}>
                {tier.savings || ' '}
              </div>
            </div>
          ))}
        </div>

        {items && items.length > 0 && (
          <>
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: FG3,
                margin: '20px 0 12px',
              }}
            >
              Every tier includes
            </div>
            <ul
              style={{
                listStyle: 'none',
                padding: 0,
                margin: '0 auto',
                maxWidth: 620,
                textAlign: 'left',
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '6px 20px',
              }}
            >
              {items.map((item, i) => (
                <li key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: FG1 }}>
                  <CheckIcon />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        <a
          href={ctaHref || '/'}
          style={{
            ...ctaButtonStyle('primary'),
            padding: '12px 32px',
            fontSize: 14,
            marginTop: 20,
          }}
        >
          {ctaText || 'Get Started'}
        </a>

        {note && <PricingNote note={note} />}
      </div>
    </div>
  );
}

function PricingNote({ note }) {
  return (
    <div
      style={{
        marginTop: 20,
        padding: '14px 22px',
        background: note.bg || 'var(--color-app-highlight-soft)',
        border: `1px solid ${note.border || 'color-mix(in srgb, var(--color-gold-500) 35%, transparent)'}`,
        borderRadius: 12,
        maxWidth: 460,
        margin: '20px auto 0',
        textAlign: 'left',
      }}
    >
      <p style={{ fontSize: 13, fontWeight: 700, color: note.titleColor || 'var(--color-gold-700)', margin: '0 0 4px' }}>
        {note.title}
      </p>
      <p style={{ fontSize: 13, color: note.textColor || FG2, margin: 0, lineHeight: 1.55 }}>
        {note.text}
      </p>
    </div>
  );
}

function CheckIcon({ style }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      style={{ flexShrink: 0, color: 'var(--color-success)', ...style }}
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.7-9.3a1 1 0 00-1.4-1.4L9 10.6 7.7 9.3a1 1 0 00-1.4 1.4l2 2a1 1 0 001.4 0l4-4z"
      />
    </svg>
  );
}
