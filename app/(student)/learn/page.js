// Student · Learn. Server Component — lessons, topics, and
// progress all resolve server-side; the legacy version fetched
// /api/lessons three times from a useEffect.
//
// Filters drive off URL query params (?q=search, ?domain=X). The
// tiny filter form is a client island that submits via <form
// method="GET">; everything else stays on the server.

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { PageHeader } from '@/lib/ui/PageHeader';
import { estimateLessonMinutes, formatLessonDuration } from '@/lib/lesson/duration.mjs';
import { Card } from '@/lib/ui/Card';
import { LearnFilter } from './LearnFilter';
import s from './Learn.module.css';
import { IconTile } from '@/lib/ui/IconTile';
import { ToneTile, TintTileRow } from '@/lib/ui/TintTile';
import { CorrectIcon, MathIcon, ReadingWritingIcon, ResourceIcon, TimeSpentIcon } from '@/lib/ui/icons';
import { SAT_TAXONOMY } from '@/lib/practice/sat-taxonomy';

const SUBJECT_BY_DOMAIN_NAME = new Map(SAT_TAXONOMY.map((d) => [d.name, d.subjectCode]));

// A lesson's subject is the one all its tagged domains share; mixed or
// untagged lessons fall back to a neutral lesson icon.
function lessonSubject(topics) {
  const subjects = new Set(topics.map((t) => SUBJECT_BY_DOMAIN_NAME.get(t.domain_name)).filter(Boolean));
  return subjects.size === 1 ? [...subjects][0] : null;
}

export const dynamic = 'force-dynamic';

const LESSON_LIST_LIMIT = 500;

export default async function StudentLearnPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const query = typeof sp.q === 'string' ? sp.q.trim() : '';
  const domainFilter = typeof sp.domain === 'string' ? sp.domain : '';

  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') {
    redirect('/tutor/dashboard');
  }
  if (profile.role === 'practice') redirect('/subscribe');

  // Pull the full library and supporting metadata in parallel.
  // The list size is bounded by LESSON_LIST_LIMIT because every
  // row carries a small payload and the page filters in memory
  // afterwards — once the library outgrows that bound, shift to
  // keyset pagination.
  const [lessonsRes, allTopicsRes, domainListRes] = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title, description, author_id, status, visibility, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(LESSON_LIST_LIMIT),
    supabase
      .from('lesson_topics')
      .select('lesson_id, domain_name, skill_code'),
    // Domain dropdown options. Cheap distinct-list via the same
    // lesson_topics table; we de-dupe in memory because PostgREST
    // doesn't expose DISTINCT directly.
    supabase
      .from('lesson_topics')
      .select('domain_name'),
  ]);

  const lessons = (lessonsRes.data ?? []).filter((l) => l.status === 'published');
  const lessonIds = lessons.map((l) => l.id);

  const topicsByLesson = new Map();
  for (const row of allTopicsRes.data ?? []) {
    if (!topicsByLesson.has(row.lesson_id)) topicsByLesson.set(row.lesson_id, []);
    topicsByLesson.get(row.lesson_id).push({
      domain_name: row.domain_name,
      skill_code: row.skill_code,
    });
  }

  // Authors, progress, and duration estimates, fetched only for the
  // rows we'll actually render. All lookups are batched via .in().
  const [authorMap, progressMap, durationMap] = await Promise.all([
    fetchAuthorMap(supabase, lessons),
    fetchProgressMap(supabase, user.id, lessonIds),
    fetchDurationMap(supabase, lessonIds),
  ]);

  const domains = Array.from(new Set(
    (domainListRes.data ?? []).map((r) => r.domain_name).filter(Boolean),
  )).sort();

  const enriched = lessons.map((l) => ({
    ...l,
    author_name: authorMap.get(l.author_id) ?? null,
    topics: topicsByLesson.get(l.id) ?? [],
    progress: progressMap.get(l.id) ?? null,
    duration: durationMap.get(l.id) ?? null,
  }));

  const filtered = enriched.filter((l) => {
    if (query) {
      const q = query.toLowerCase();
      const inTitle = (l.title ?? '').toLowerCase().includes(q);
      const inDesc = (l.description ?? '').toLowerCase().includes(q);
      if (!inTitle && !inDesc) return false;
    }
    if (domainFilter) {
      if (!l.topics.some((t) => t.domain_name === domainFilter)) return false;
    }
    return true;
  });

  return (
    <main className={s.page}>
      <PageHeader
        className={s.pageHead}
        eyebrow="Study"
        title="Lessons"
        description="Short lessons on each skill. Search, or filter by topic."
      />

      {enriched.length > 0 && (
        <div className={s.tiles}>
        <TintTileRow min={180}>
          <ToneTile icon={ResourceIcon} neutralPalette="success" label="Lessons"
            value={enriched.length} sub="Published for you" />
          <ToneTile icon={TimeSpentIcon} neutralPalette="amber" label="In progress"
            value={enriched.filter((l) => l.progress === 'in_progress').length} sub="Started, not finished" />
          <ToneTile icon={CorrectIcon} label="Completed"
            value={enriched.filter((l) => l.progress === 'completed').length}
            sub={`of ${enriched.length} lessons`}
            meter={Math.round((100 * enriched.filter((l) => l.progress === 'completed').length) / enriched.length)}
            tone={enriched.some((l) => l.progress === 'completed') ? 'good' : 'neutral'} />
        </TintTileRow>
        </div>
      )}

      <LearnFilter currentQuery={query} currentDomain={domainFilter} domains={domains} />

      {filtered.length === 0 ? (
        <Card className={s.emptyCard}>
          <p className={s.emptyText}>No lessons match those filters.</p>
        </Card>
      ) : (
        <div className={s.lessonList}>
          {filtered.map((lesson) => {
            const subject = lessonSubject(lesson.topics);
            return (
            <a
              key={lesson.id}
              href={`/learn/${lesson.id}`}
              className={s.lessonCardLink}
            >
              <Card className={s.lessonCard} data-progress={lesson.progress ?? 'none'}>
                <IconTile
                  icon={subject === 'math' ? MathIcon : subject === 'rw' ? ReadingWritingIcon : ResourceIcon}
                  palette={subject ?? 'success'}
                  size="md"
                />
                <div className={s.lessonCardBody}>
                  <div className={s.lessonCardHeader}>
                    <span className={s.lessonTitle}>{lesson.title}</span>
                    {lesson.progress && (
                      <span
                        className={
                          lesson.progress === 'completed'
                            ? `${s.lessonBadge} ${s.lessonBadgeDone}`
                            : `${s.lessonBadge} ${s.lessonBadgeProgress}`
                        }
                      >
                        {lesson.progress === 'completed' ? 'Completed' : 'In progress'}
                      </span>
                    )}
                    {lesson.duration && (
                      <span className={s.lessonDuration}>{lesson.duration}</span>
                    )}
                  </div>
                  {lesson.description && (
                    <p className={s.lessonDescription}>{lesson.description}</p>
                  )}
                  {lesson.topics.length > 0 && (
                    <div className={s.lessonTopics}>
                      {lesson.topics.map((t, i) => (
                        <span key={i} className={s.lessonTopic}>
                          {t.skill_code || t.domain_name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {lesson.author_name && (
                  <div className={s.lessonAuthor}>by {lesson.author_name}</div>
                )}
              </Card>
            </a>
            );
          })}
        </div>
      )}
    </main>
  );
}

async function fetchAuthorMap(supabase, lessons) {
  const authorIds = [...new Set(lessons.map((l) => l.author_id).filter(Boolean))];
  const map = new Map();
  if (authorIds.length === 0) return map;
  const { data: authors } = await supabase
    .from('profiles')
    .select('id, first_name, last_name')
    .in('id', authorIds);
  for (const a of authors ?? []) {
    // No 'Unknown' sentinel — a missing name means no byline at all.
    const name = [a.first_name, a.last_name].filter(Boolean).join(' ');
    if (name) map.set(a.id, name);
  }
  return map;
}

// Duration estimates come from the block mix (rule-of-thumb minutes
// per block type; no stored column). Chunked well below PostgREST's
// 1000-row response cap — at ~40 blocks per lesson, 20 lessons per
// request stays safely under it; a truncated response would silently
// understate every estimate in the tail.
async function fetchDurationMap(supabase, lessonIds) {
  const map = new Map();
  if (lessonIds.length === 0) return map;
  const chunks = [];
  for (let i = 0; i < lessonIds.length; i += 20) {
    chunks.push(lessonIds.slice(i, i + 20));
  }
  const results = await Promise.all(chunks.map((ids) => (
    supabase
      .from('lesson_blocks')
      .select('lesson_id, block_type')
      .in('lesson_id', ids)
  )));
  const typesByLesson = new Map();
  for (const result of results) {
    for (const row of result.data ?? []) {
      if (!typesByLesson.has(row.lesson_id)) typesByLesson.set(row.lesson_id, []);
      typesByLesson.get(row.lesson_id).push(row.block_type);
    }
  }
  for (const [lessonId, types] of typesByLesson) {
    map.set(lessonId, formatLessonDuration(estimateLessonMinutes(types)));
  }
  return map;
}

async function fetchProgressMap(supabase, userId, lessonIds) {
  const map = new Map();
  if (lessonIds.length === 0) return map;
  const { data: rows } = await supabase
    .from('lesson_progress')
    .select('lesson_id, completed_at')
    .eq('student_id', userId)
    .in('lesson_id', lessonIds);
  for (const p of rows ?? []) {
    map.set(p.lesson_id, p.completed_at ? 'completed' : 'in_progress');
  }
  return map;
}
