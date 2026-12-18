import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { withAuthoringGuide, voiceLessonIds, addVoiceExamples } from './authoringGuide.server.ts';

test('both output modes retain the tool contract and share voice, checks and Desmos rules', () => {
  for (const mode of ['block', 'lesson'] as const) {
    const prompt = withAuthoringGuide('tool contract', mode);
    assert.ok(prompt.endsWith('tool contract'));
    assert.match(prompt, /Sound like Studyworks/);
    assert.match(prompt, /Never make students identify a procedure/);
    assert.match(prompt, /Use capital .X. for .x./);
    assert.equal(prompt.includes('Solve the opener twice'), mode === 'lesson');
    assert.doesNotMatch(prompt, /## 7\. Worked example|lesson_revisions/);
  }
});

const approved = '2026-12-16T05:00:00Z';
function release(id: string, title: string, reviewed_at = approved, updated_at = reviewed_at) {
  return { reviewed_at, lesson: { id, title, updated_at } };
}

test('prefer relevant current reviews, honor the NY cutoff and deduplicate lessons', () => {
  const rows = [
    release('other', 'Transitions and punctuation'),
    release('changed', 'Graphing equations', approved, '2026-12-17T06:00:00Z'),
    release('early', 'Graphing equations', '2026-12-16T04:59:59Z'),
    { reviewed_at: approved, lesson: null },
    release('a', 'Solving equations'),
    release('b', 'Graphing equations'),
    release('b', 'Graphing equations'),
    release('c', 'Graphing with Desmos'),
  ];
  assert.deepEqual(voiceLessonIds(rows, 'Graphing equations'), ['b', 'a']);
  assert.deepEqual(voiceLessonIds(rows, 'Rhetorical synthesis'), []);
});

test('use only short live text samples, with a fallback when RLS hides releases', async () => {
  let visible = true;
  const client = createClient<Database>('https://test.invalid', 'placeholder', {
    global: {
      fetch: async input => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/lesson_revisions')) {
          const reviewed = url.searchParams.get('state') === 'eq.approved'
            && url.searchParams.get('lesson.visibility') === 'eq.shared'
            && url.searchParams.get('lesson.status') === 'eq.published';
          return Response.json(visible && reviewed ? [release('a', 'Graphing')] : []);
        }
        return Response.json(url.searchParams.get('block_type') === 'eq.text'
          ? [{ html: '<p>What caught your eye about that intercept?</p>' }, { html: 'Only 6% of students get this problem right.' }]
          : []);
      },
    },
  });
  const message = await addVoiceExamples(client, 'Actual request', 'Graphing');
  assert.match(message, /What caught your eye/);
  assert.doesNotMatch(message, /<p>|6%/);
  assert.ok(message.endsWith('Actual request'));
  visible = false;
  assert.equal(await addVoiceExamples(client, 'Actual request', 'Graphing'), 'Actual request');
});
