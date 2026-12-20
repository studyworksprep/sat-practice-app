// Types and pure helpers shared by the lesson-pack server queries,
// server actions and the builder island. No server-only imports, so
// the client bundle can use it too.

export type PackTestType = 'sat' | 'act';

export const MAX_QUESTIONS_PER_PACK = 200;
export const LIBRARY_PAGE_SIZE = 25;

/** One question as the builder lists it — the same shape for both
 *  tests, so the row components don't branch. SAT: group = domain,
 *  topic = skill, level = score band (1–7). ACT: group = section,
 *  topic = category (subtopic = subcategory), level = difficulty
 *  (1–5). */
export type PackQuestion = {
  id: string;
  code: string;
  source?: string | null;
  questionType: string;
  group: string | null;
  topic: string | null;
  subtopic: string | null;
  level: number | null;
  snippet: string;
  hasPassage: boolean;
  /** False once the question has been unpublished, flagged broken or
   *  retired. It stays in the pack (so the tutor decides) but is left
   *  out of any assignment made from it. */
  available: boolean;
};

export type LibraryPage = {
  rows: PackQuestion[];
  total: number;
  page: number;
  pageSize: number;
};

/** Which SAT questions the library searches. 'main' is the standard
 *  bank; 'extra' is the opt-in import sets (docs/database.md
 *  "Question pools and import batches"). Ignored for ACT. */
export type QuestionSet = 'main' | 'extra' | 'all';

export type LibraryFilters = {
  q: string;
  group: string;
  topic: string;
  levels: number[];
  type: '' | 'mcq' | 'spr';
  tagIds: string[];
  set: QuestionSet;
};

export const EMPTY_FILTERS: LibraryFilters = {
  q: '',
  group: '',
  topic: '',
  levels: [],
  type: '',
  tagIds: [],
  set: 'main',
};

export function hasActiveFilters(f: LibraryFilters): boolean {
  return Boolean(
    f.q || f.group || f.topic || f.type || f.levels.length || f.tagIds.length || f.set !== 'main',
  );
}

/** Filter-dropdown options: one entry per group with its topics. */
export type PackTaxonomy = Array<{
  group: string;
  label: string;
  topics: string[];
}>;

export const LEVELS: Record<PackTestType, readonly number[]> = {
  sat: [1, 2, 3, 4, 5, 6, 7],
  act: [1, 2, 3, 4, 5],
};

export const LEVEL_NAME: Record<PackTestType, string> = {
  sat: 'Band',
  act: 'Level',
};

export const TEST_LABEL: Record<PackTestType, string> = { sat: 'SAT', act: 'ACT' };

export type LevelBucket = 'easy' | 'med' | 'hard';

/** Easy / medium / hard grouping for badge colors and the pack's
 *  difficulty mix. SAT bands 1–3 / 4–5 / 6–7; ACT levels 1–2 / 3 /
 *  4–5. */
export function levelBucket(testType: PackTestType, level: number | null): LevelBucket | null {
  if (level == null) return null;
  if (testType === 'act') return level <= 2 ? 'easy' : level === 3 ? 'med' : 'hard';
  return level <= 3 ? 'easy' : level <= 5 ? 'med' : 'hard';
}

export function isPackTestType(value: unknown): value is PackTestType {
  return value === 'sat' || value === 'act';
}

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&rsquo;': "'",
  '&lsquo;': "'",
  '&rdquo;': '"',
  '&ldquo;': '"',
  '&mdash;': '—',
  '&ndash;': '–',
};

/** Plain-text preview of a stem. Runs on the server so list payloads
 *  carry ~160 characters per question instead of the full HTML
 *  (which can include inline images). */
export function stemSnippet(html: string | null | undefined, limit = 160): string {
  if (!html) return '';
  const plain = html
    .replace(/<img[^>]*>/g, ' [image] ')
    .replace(/<(svg|math|table)[\s\S]*?<\/\1>/g, (_m, tag) => (tag === 'table' ? ' [table] ' : ' [figure] '))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? ' ')
    .replace(/\\[()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= limit) return plain;
  return plain.slice(0, limit).trimEnd() + '…';
}

/** What the preview panel needs to draw a full question with
 *  QuestionRenderer in review mode. */
export type QuestionPreview = {
  question: {
    questionId: string;
    questionType: 'mcq' | 'spr';
    stimulusHtml: string | undefined;
    stemHtml: string;
    options: Array<{ id: string; label: string; content_html: string }>;
    taxonomy: { domain_code: string | null };
    qrefOrdinal: number | null;
  };
  result: {
    correctOptionId: string | null;
    correctAnswerDisplay: string | null;
    rationaleHtml: string | null;
  };
  /** Link to the full review page, where one exists (SAT). */
  reviewHref: string | null;
};
