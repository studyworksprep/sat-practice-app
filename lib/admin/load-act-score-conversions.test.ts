import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { loadActScoreConversions } from './load-act-score-conversions.ts';

const latest = 'ACT-2026-December-FormA1R';
const forms = [...Array.from({ length: 8 }, (_, i) => 'ACT-2025-Form' + i), latest];
const rows = forms.flatMap(source_test =>
  Object.entries({ english: 40, math: source_test === latest ? 39 : 41, reading: 27, science: 34 }).flatMap(([section, max]) =>
    Array.from({ length: max + 1 }, (_, raw_score) => ({
      source_test, section, raw_score, scaled_score: 1 + Math.floor(raw_score * 35 / max),
    }))));

function database(failLater = false) {
  return createClient<Database>('https://test.invalid', 'placeholder', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const params = url.searchParams;
      assert.equal(url.pathname, '/rest/v1/act_score_conversion');
      assert.equal(params.get('order'), 'source_test.asc,section.asc,raw_score.asc');
      const start = Number(params.get('offset'));
      if (failLater && start > 0) return Response.json({ message: 'Page unavailable' }, { status: 400 });
      const page = rows.slice(start, start + Math.min(1000, Number(params.get('limit') ?? 1000)));
      const total = new Headers(init?.headers).get('prefer') === 'count=exact' ? rows.length : '*';
      const data = params.get('select') === 'source_test,section'
        ? page.map(({ source_test, section }) => ({ source_test, section })) : page;
      return Response.json(data, { headers: { 'Content-Range': `${start}-${start + page.length - 1}/${total}` } });
    } },
  });
}

test('admin scale counts and editable scores include forms beyond the first 1,000 rows', async () => {
  const db = database();
  const { data: firstPage } = await db.from('act_score_conversion')
    .select('source_test, section, raw_score, scaled_score')
    .order('source_test').order('section').order('raw_score').throwOnError();
  assert.equal(firstPage.length, 1000);
  assert.equal(firstPage.some(row => row.source_test === latest), false);
  assert.deepEqual(await loadActScoreConversions(db, 'scores'), rows);
  assert.deepEqual(await loadActScoreConversions(db, 'counts'),
    rows.map(({ source_test, section }) => ({ source_test, section })));
});

test('a failed later page cannot look like a missing scale', async () => {
  await assert.rejects(loadActScoreConversions(database(true), 'scores'), { message: 'Page unavailable' });
});
