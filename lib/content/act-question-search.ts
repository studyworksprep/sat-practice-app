// Apply search to the caller's existing query so role, visibility and
// library filters stay in force for exact code lookups as well as text.
type SearchQuery<Q> = {
  eq(column: 'display_code', value: string): Q;
  ilike(column: 'stem_html', pattern: string): Q;
  or(filters: string): Q;
};

export function searchActQuestions<Q extends SearchQuery<Q>>(query: Q, value: string): Q {
  const term = value.trim();
  if (!term) return query;

  // A full bank code can use the unique index without scanning stems.
  const code = /^ACT[-\s]?([EMRS])[-\s]?(\d{5,})$/i.exec(term);
  if (code) return query.eq('display_code', 'ACT-' + code[1].toUpperCase() + '-' + code[2]);

  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  // Only identifier characters enter the raw PostgREST or() expression.
  // Send punctuation in free text (including commas and parentheses)
  // directly to ilike so it cannot change the filter structure.
  if (!/^[\w .:/-]+$/.test(term)) return query.ilike('stem_html', pattern);

  return query.or(
    ['display_code', 'external_id', 'source_test', 'stem_html']
      .map((column) => column + '.ilike.' + pattern)
      .join(','),
  );
}
