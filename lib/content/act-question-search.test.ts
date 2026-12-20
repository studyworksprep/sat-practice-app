import assert from 'node:assert/strict';
import test from 'node:test';
import { searchActQuestions } from './act-question-search.ts';

class Query {
  filters: string[] = [];
  eq(column: string, value: string) {
    this.filters.push(column + '.eq.' + value);
    return this;
  }
  or(filters: string) {
    this.filters.push('or(' + filters + ')');
    return this;
  }
  ilike(column: string, pattern: string) {
    this.filters.push(column + '.ilike.' + pattern);
    return this;
  }
}

test('all ACT section codes use exact lookup on the already-filtered query', () => {
  for (const [term, expected] of [
    ['ACT-M-00123', 'ACT-M-00123'],
    ['  act-e-00987  ', 'ACT-E-00987'],
    ['act r 00001', 'ACT-R-00001'],
    ['ACTS100005', 'ACT-S-100005'],
  ]) {
    const query = new Query().eq('is_broken', 'false');
    assert.equal(searchActQuestions(query, term), query);
    assert.deepEqual(query.filters, ['is_broken.eq.false', 'display_code.eq.' + expected]);
  }
});

test('partial codes, old IDs, form names and question text remain searchable', () => {
  for (const term of ['ACT-M-00', '2025-Oct-M-0027', 'Form 12', 'water in a tank']) {
    const [search] = searchActQuestions(new Query(), term).filters;
    for (const column of ['display_code', 'external_id', 'source_test', 'stem_html']) {
      assert.ok(search.includes(column + '.ilike.%' + term + '%'));
    }
  }
  assert.deepEqual(searchActQuestions(new Query(), '  ').filters, []);
});

test('free text cannot add PostgREST conditions or LIKE wildcards', () => {
  const query = searchActQuestions(new Query(), 'V(t),is_broken.eq.true_50%');
  assert.deepEqual(query.filters, ['stem_html.ilike.%V(t),is\\_broken.eq.true\\_50\\%%']);
});
