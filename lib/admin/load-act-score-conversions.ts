import { fetchAllCounted } from '../api/paginate.ts';
import type { TypedSupabaseClient } from '../supabase/server';

// A single form spans many rows. Use the full primary key for stable
// windows even when the forms page only needs to count rows by section.
export function loadActScoreConversions(supabase: TypedSupabaseClient, view: 'counts' | 'scores') {
  const order = [{ column: 'source_test' }, { column: 'section' }, { column: 'raw_score' }];
  if (view === 'counts') {
    return fetchAllCounted(options => supabase.from('act_score_conversion')
      .select('source_test, section', options), { order });
  }
  return fetchAllCounted(options => supabase.from('act_score_conversion')
    .select('source_test, section, raw_score, scaled_score', options), { order });
}
