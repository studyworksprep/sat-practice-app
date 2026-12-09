// Visual tag for an assignment's type. Two variants:
//
//   variant="pill" (default)  — colored pill with full label text
//                              ("Questions", "Lesson", "Practice Test").
//                              Used in list/detail headers.
//
//   variant="compact"         — narrow square with 1-2 letter
//                              abbreviation (Q / L / PT). Used in
//                              tight rows (dashboard panel,
//                              student-detail assignment list).
//
// Both draw from the same color palette so the eye associates type
// → color consistently across the product.

const TYPE_META = {
  questions:     { bg: 'var(--tile-violet-bg)', fg: 'var(--tile-violet-fg)', full: 'Questions',     short: 'Q'  },
  lesson:        { bg: 'var(--color-emerald-50)', fg: 'var(--color-emerald-700)', full: 'Lesson',        short: 'L'  },
  // Lesson packs reuse the lesson palette — same family, more
  // specific source. Short label is "LP" so it doesn't collide
  // with plain Lesson in the compact variant.
  lesson_pack:   { bg: 'var(--color-emerald-50)', fg: 'var(--color-emerald-700)', full: 'Lesson Pack',   short: 'LP' },
  practice_test: { bg: 'var(--color-orange-50)', fg: 'var(--color-orange-700)', full: 'Practice Test', short: 'PT' },
};

const FALLBACK = { bg: 'var(--color-gray-100)', fg: 'var(--color-gray-700)', full: '?', short: '?' };

/**
 * @param {object} props
 * @param {'questions'|'lesson'|'lesson_pack'|'practice_test'} props.type
 * @param {'pill'|'compact'} [props.variant='pill']
 */
export function AssignmentTypeBadge({ type, variant = 'pill' }) {
  const meta = TYPE_META[type] ?? { ...FALLBACK, full: String(type), short: String(type)[0]?.toUpperCase() ?? '?' };

  if (variant === 'compact') {
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 20,
        borderRadius: 4,
        fontSize: '0.7rem',
        fontWeight: 700,
        background: meta.bg,
        color: meta.fg,
        flexShrink: 0,
      }}>
        {meta.short}
      </span>
    );
  }

  return (
    <span style={{
      display: 'inline-block',
      padding: '0.125rem 0.5rem',
      borderRadius: 999,
      fontSize: '0.7rem',
      fontWeight: 600,
      background: meta.bg,
      color: meta.fg,
      flexShrink: 0,
    }}>
      {meta.full}
    </span>
  );
}
