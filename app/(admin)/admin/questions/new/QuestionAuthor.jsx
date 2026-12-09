'use client';

// Admin question-authoring form. Composes the RichEditor surfaces
// (stimulus / stem / rationale / per-option content) with the
// taxonomy, difficulty, and answer-key controls, then hands a single
// structured payload to the createQuestion Server Action, which does
// the HTML serialization + insert. The writer picks a source from
// the dropdown (or types a new one); default is 'studyworks'. Rows
// are unpublished by default.
//
// When invoked with a fixed `source` prop (e.g. from the "generate
// alternate" flow that always writes source='generated'), the
// dropdown is suppressed and that source is used verbatim.

import { useMemo, useState, useTransition } from 'react';
import { RichEditor } from './RichEditor';
import { domainsForSubject, findDomain } from '@/lib/practice/sat-taxonomy';
import { docToBankHtml, docToBankHtmlOrNull } from '@/lib/content/bank-html';
import { createQuestion } from './actions';

const SUBJECTS = [
  { code: 'math', name: 'Math' },
  { code: 'rw', name: 'Reading & Writing' },
];

function letter(i) {
  return String.fromCharCode(65 + i);
}

let optionSeq = 0;
function newOption(initialHtml) {
  optionSeq += 1;
  return { id: `opt-${optionSeq}`, doc: null, initialHtml: initialHtml ?? null };
}

function initialOptions(initial) {
  if (initial?.options?.length) {
    return initial.options.map((o) => newOption(o.contentHtml));
  }
  return [newOption(), newOption(), newOption(), newOption()];
}

function subjectForInitial(initial) {
  if (initial?.subject) return initial.subject;
  const dom = findDomain(initial?.domainCode);
  return dom?.subjectCode ?? 'math';
}

const ADD_NEW_SOURCE = '__add_new__';

/**
 * @param {object} [props.initial]  Pre-filled values (e.g. an AI-generated
 *   draft). Editor surfaces take HTML strings (stimulusHtml/stemHtml/
 *   rationaleHtml and options[].contentHtml); the rest are scalars.
 * @param {string} [props.source]   When set, locks the source (used by the
 *   "generate alternate" flow which always writes 'generated'). When
 *   omitted, the form shows a source dropdown.
 * @param {string[]} [props.availableSources]  Distinct existing sources
 *   for the dropdown; ignored when `source` is set.
 * @param {string} [props.submitLabel]
 */
export function QuestionAuthor({
  initial = null,
  source = null,
  availableSources = ['studyworks'],
  submitLabel = 'Create question',
}) {
  const sourceLocked = typeof source === 'string' && source.length > 0;
  const sourceOptions = useMemo(() => {
    const set = new Set(['studyworks', ...(availableSources ?? [])]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableSources]);
  const [selectedSource, setSelectedSource] = useState(
    sourceLocked ? source : 'studyworks',
  );
  // Populated only while the writer is entering a brand-new source.
  const [newSourceInput, setNewSourceInput] = useState('');
  const isAddingSource = selectedSource === ADD_NEW_SOURCE;
  const [questionType, setQuestionType] = useState(initial?.questionType ?? 'mcq');
  const [subject, setSubject] = useState(() => subjectForInitial(initial));
  const [domainCode, setDomainCode] = useState(initial?.domainCode ?? '');
  const [skillCode, setSkillCode] = useState(initial?.skillCode ?? '');
  const [difficulty, setDifficulty] = useState(initial?.difficulty != null ? String(initial.difficulty) : '');
  const [scoreBand, setScoreBand] = useState(initial?.scoreBand != null ? String(initial.scoreBand) : '');

  // The editors are seeded via initialContent (HTML) and emit their
  // parsed ProseMirror JSON on mount, so these hold JSON even before
  // the admin makes an edit.
  const [stimulusDoc, setStimulusDoc] = useState(null);
  const [stemDoc, setStemDoc] = useState(null);
  const [rationaleDoc, setRationaleDoc] = useState(null);

  const [options, setOptions] = useState(() => initialOptions(initial));
  const [correctIndex, setCorrectIndex] = useState(initial?.correctIndex ?? 0);

  const [sprAnswers, setSprAnswers] = useState(initial?.sprAnswers ?? '');
  const [sprTolerance, setSprTolerance] = useState(initial?.sprTolerance ?? '');

  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const domains = useMemo(() => domainsForSubject(subject), [subject]);
  const skills = useMemo(() => findDomain(domainCode)?.skills ?? [], [domainCode]);

  function onSubjectChange(next) {
    setSubject(next);
    setDomainCode('');
    setSkillCode('');
  }
  function onDomainChange(next) {
    setDomainCode(next);
    setSkillCode('');
  }

  function updateOptionDoc(id, doc) {
    setOptions((prev) => prev.map((o) => (o.id === id ? { ...o, doc } : o)));
  }
  function addOption() {
    setOptions((prev) => [...prev, newOption()]);
  }
  function removeOption(index) {
    setOptions((prev) => prev.filter((_, i) => i !== index));
    setCorrectIndex((prev) => {
      if (index === prev) return 0;
      return index < prev ? prev - 1 : prev;
    });
  }

  function onSubmit(e) {
    e.preventDefault();
    setError(null);

    let submittedSource;
    if (sourceLocked) {
      submittedSource = source;
    } else if (isAddingSource) {
      const trimmed = newSourceInput.trim();
      if (!trimmed) {
        setError('Enter a name for the new source.');
        return;
      }
      submittedSource = trimmed;
    } else {
      submittedSource = selectedSource;
    }

    const payload = {
      question_type: questionType,
      domain_code: domainCode,
      skill_code: skillCode,
      difficulty,
      score_band: scoreBand,
      // Serialize to clean bank HTML on the client so only plain strings
      // cross the Server Action boundary (raw ProseMirror JSON would be
      // wrapped as a temporary client reference and fail server-side).
      stem_html: docToBankHtml(stemDoc, 'stem'),
      stimulus_html: docToBankHtmlOrNull(stimulusDoc, 'stimulus'),
      rationale_html: docToBankHtmlOrNull(rationaleDoc, 'rationale'),
      source: submittedSource,
    };
    if (questionType === 'mcq') {
      payload.options = options.map((o, i) => ({
        label: letter(i),
        content_html: docToBankHtml(o.doc, 'option'),
      }));
      payload.correct_option_label = letter(correctIndex);
    } else {
      payload.spr_answers = sprAnswers.split('\n').map((s) => s.trim()).filter(Boolean);
      payload.spr_tolerance = sprTolerance;
    }

    startTransition(async () => {
      const res = await createQuestion(payload);
      // On success the action redirects; we only get here on failure.
      if (res?.error) setError(res.error);
    });
  }

  return (
    <form onSubmit={onSubmit} style={S.form}>
      {initial?.figureNote && (
        <div style={S.figureBanner}>
          <strong>Figure needed:</strong> {initial.figureNote} Use the image
          button (🖼) in the relevant editor to upload it.
        </div>
      )}

      {/* ── Metadata ─────────────────────────────────────────── */}
      <section style={S.card}>
        <h2 style={S.cardTitle}>Classification</h2>
        <div style={S.grid}>
          <Labeled label="Question type">
            <select value={questionType} onChange={(e) => setQuestionType(e.target.value)} style={S.select}>
              <option value="mcq">Multiple choice (MCQ)</option>
              <option value="spr">Student-produced response (SPR)</option>
            </select>
          </Labeled>
          <Labeled label="Subject">
            <select value={subject} onChange={(e) => onSubjectChange(e.target.value)} style={S.select}>
              {SUBJECTS.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Domain">
            <select value={domainCode} onChange={(e) => onDomainChange(e.target.value)} style={S.select}>
              <option value="">— select —</option>
              {domains.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Skill">
            <select value={skillCode} onChange={(e) => setSkillCode(e.target.value)} style={S.select} disabled={!domainCode}>
              <option value="">— select —</option>
              {skills.map((sk) => <option key={sk.code} value={sk.code}>{sk.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Difficulty (optional)">
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} style={S.select}>
              <option value="">—</option>
              <option value="1">1 · Easy</option>
              <option value="2">2 · Medium</option>
              <option value="3">3 · Hard</option>
            </select>
          </Labeled>
          <Labeled label="Score band (optional)">
            <select value={scoreBand} onChange={(e) => setScoreBand(e.target.value)} style={S.select}>
              <option value="">—</option>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Labeled>
          {!sourceLocked && (
            <Labeled label="Source">
              <select
                value={selectedSource}
                onChange={(e) => {
                  setSelectedSource(e.target.value);
                  if (e.target.value !== ADD_NEW_SOURCE) setNewSourceInput('');
                }}
                style={S.select}
              >
                {sourceOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                <option value={ADD_NEW_SOURCE}>+ Add new source…</option>
              </select>
              {isAddingSource && (
                <input
                  type="text"
                  value={newSourceInput}
                  onChange={(e) => setNewSourceInput(e.target.value)}
                  placeholder="New source name"
                  autoFocus
                  maxLength={64}
                  style={{ ...S.select, marginTop: '0.4rem' }}
                />
              )}
            </Labeled>
          )}
        </div>
      </section>

      {/* ── Stimulus ─────────────────────────────────────────── */}
      <section style={S.card}>
        <h2 style={S.cardTitle}>Stimulus <span style={S.optional}>optional — passage, data table, or setup</span></h2>
        <RichEditor
          initialContent={initial?.stimulusHtml ?? null}
          onChange={setStimulusDoc}
          tools={{ tables: true, images: true, displayMath: true }}
          placeholder="Passage, table, figure, or a standalone equation…"
        />
      </section>

      {/* ── Stem ─────────────────────────────────────────────── */}
      <section style={S.card}>
        <h2 style={S.cardTitle}>Question stem <span style={S.required}>required</span></h2>
        <RichEditor
          initialContent={initial?.stemHtml ?? null}
          onChange={setStemDoc}
          tools={{ tables: false, images: true, displayMath: false }}
          placeholder="The question sentence — What…, Which…, If…"
        />
      </section>

      {/* ── Answer key ───────────────────────────────────────── */}
      {questionType === 'mcq' ? (
        <section style={S.card}>
          <h2 style={S.cardTitle}>Answer choices <span style={S.optional}>select the correct one</span></h2>
          <div style={S.options}>
            {options.map((opt, i) => (
              <div key={opt.id} style={S.optionRow}>
                <label style={S.optionPick} title="Mark correct">
                  <input
                    type="radio"
                    name="correct"
                    checked={correctIndex === i}
                    onChange={() => setCorrectIndex(i)}
                  />
                  <span style={S.optionLabel}>{letter(i)}</span>
                </label>
                <div style={{ flex: 1 }}>
                  <RichEditor
                    initialContent={opt.initialHtml ?? null}
                    onChange={(doc) => updateOptionDoc(opt.id, doc)}
                    tools={{ tables: false, images: true, displayMath: true }}
                    placeholder="Answer choice…"
                  />
                </div>
                {options.length > 2 && (
                  <button type="button" onClick={() => removeOption(i)} style={S.removeBtn} title="Remove choice">×</button>
                )}
              </div>
            ))}
          </div>
          <button type="button" onClick={addOption} style={S.addBtn}>+ Add choice</button>
        </section>
      ) : (
        <section style={S.card}>
          <h2 style={S.cardTitle}>Accepted answers <span style={S.optional}>one per line</span></h2>
          <textarea
            value={sprAnswers}
            onChange={(e) => setSprAnswers(e.target.value)}
            rows={4}
            placeholder={'1/14\n.0714\n0.0714'}
            style={S.textarea}
          />
          <Labeled label="Numeric tolerance (optional)">
            <input
              type="text"
              inputMode="decimal"
              value={sprTolerance}
              onChange={(e) => setSprTolerance(e.target.value)}
              placeholder="e.g. 0.01"
              style={{ ...S.select, maxWidth: '10rem' }}
            />
          </Labeled>
        </section>
      )}

      {/* ── Rationale ────────────────────────────────────────── */}
      <section style={S.card}>
        <h2 style={S.cardTitle}>Rationale <span style={S.optional}>optional — shown on review</span></h2>
        <RichEditor
          initialContent={initial?.rationaleHtml ?? null}
          onChange={setRationaleDoc}
          tools={{ tables: true, images: true, displayMath: true }}
          placeholder="Why the correct answer is correct…"
        />
      </section>

      {error && <div style={S.error}>{error}</div>}

      <div style={S.footer}>
        <div style={S.footerNote}>
          Saved as{' '}
          <code>
            source ={' '}
            {sourceLocked
              ? source
              : isAddingSource
                ? (newSourceInput.trim() || '…')
                : selectedSource}
          </code>
          , <strong>unpublished</strong>. You can publish it from the
          question page afterward.
        </div>
        <button type="submit" disabled={pending} style={S.submitBtn}>
          {pending ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

function Labeled({ label, children }) {
  return (
    <label style={S.labeled}>
      <span style={S.labeledText}>{label}</span>
      {children}
    </label>
  );
}

const S = {
  form: { display: 'flex', flexDirection: 'column', gap: '1.25rem' },
  figureBanner: { padding: '0.6rem 0.85rem', background: 'var(--color-blue-50)', border: '1px solid var(--color-blue-200)', color: 'var(--color-blue-800)', borderRadius: 8, fontSize: '0.9rem', lineHeight: 1.5 },
  card: { border: '1px solid var(--color-gray-200)', borderRadius: 10, padding: '1rem 1.25rem', background: 'var(--color-white)' },
  cardTitle: { fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-gray-700)', margin: '0 0 0.75rem' },
  optional: { fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--color-gray-400)', marginLeft: '0.5rem' },
  required: { fontWeight: 600, textTransform: 'none', letterSpacing: 0, color: 'var(--color-amber-700)', marginLeft: '0.5rem' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(13rem, 1fr))', gap: '0.75rem' },
  labeled: { display: 'flex', flexDirection: 'column', gap: '0.3rem' },
  labeledText: { fontSize: '0.78rem', fontWeight: 600, color: 'var(--color-gray-500)' },
  select: { padding: '0.45rem 0.5rem', border: '1px solid var(--color-gray-300)', borderRadius: 6, fontSize: '0.9rem', background: 'var(--color-white)' },
  options: { display: 'flex', flexDirection: 'column', gap: '0.75rem' },
  optionRow: { display: 'flex', alignItems: 'flex-start', gap: '0.6rem' },
  optionPick: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem', paddingTop: '0.4rem', cursor: 'pointer' },
  optionLabel: { fontWeight: 700, color: 'var(--color-gray-700)', fontSize: '0.95rem' },
  removeBtn: { alignSelf: 'flex-start', marginTop: '0.3rem', width: '1.8rem', height: '1.8rem', border: '1px solid var(--color-red-300)', color: 'var(--color-red-800)', background: 'var(--color-white)', borderRadius: 6, cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1 },
  addBtn: { marginTop: '0.75rem', padding: '0.4rem 0.85rem', background: 'var(--color-white)', color: 'var(--color-gray-700)', border: '1px dashed var(--color-gray-400)', borderRadius: 6, fontWeight: 500, cursor: 'pointer', fontSize: '0.85rem' },
  textarea: { width: '100%', padding: '0.5rem 0.75rem', border: '1px solid var(--color-gray-300)', borderRadius: 6, fontSize: '0.95rem', lineHeight: 1.4, resize: 'vertical', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', marginBottom: '0.75rem' },
  error: { padding: '0.6rem 0.85rem', background: 'var(--color-red-50)', border: '1px solid var(--color-red-200)', color: 'var(--color-red-800)', borderRadius: 8, fontSize: '0.9rem' },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', borderTop: '1px solid var(--color-gray-200)', paddingTop: '1rem' },
  footerNote: { fontSize: '0.85rem', color: 'var(--color-gray-500)' },
  submitBtn: { padding: '0.6rem 1.4rem', background: 'var(--color-green-600)', color: 'var(--color-white)', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' },
};
