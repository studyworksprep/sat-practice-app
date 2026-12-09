// Client island for one syllabus — a unit's, or a section's foundation
// syllabus ("Before Math") — written for a non-technical editor: steps
// are cards in teaching order, every action is a plain button, lessons
// are picked from a searchable list (never by id), and skills are
// chosen by name. A "what a student will see" panel runs the
// generator's own expandUnitSyllabus / expandSectionSyllabus, so the
// preview is the task list a plan emits for a student who has
// completed none of these lessons.
//
// Mutations go through ../actions and the list is refetched via
// router.refresh(), so the order shown is the order the generator
// walks.

'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/lib/ui/Button';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { SAT_TAXONOMY } from '@/lib/practice/sat-taxonomy';
import { expandSectionSyllabus, expandUnitSyllabus, type UnitStep } from '@/lib/plan/generate-plan';
import { COUNT_MAX, COUNT_MIN, MINUTES_MAX, MINUTES_MIN } from '@/lib/admin/unitSyllabus';
import { createTechnique } from '@/app/(admin)/admin/techniques/actions';
import { TechniqueForm, EMPTY_TECHNIQUE_FORM, type TechniqueFormValues } from '@/app/(admin)/admin/techniques/TechniqueForm';
import type { ActionResult } from '@/lib/types';
import {
  addUnitStep,
  deleteUnitStep,
  moveUnitStep,
  resetUnitSyllabus,
  updateUnitStep,
  type StepFormInput,
} from '../actions';
import f from '../../../forms.module.css';
import a from '../../../admin.module.css';

export interface EditorStep {
  id: string;
  position: number;
  kind: 'lesson' | 'drill';
  lessonId: string | null;
  lessonTitle: string | null;
  lessonStatus: string | null;
  role: 'practice' | 'mixed' | null;
  skillCodes: string[] | null;
  /** Lesson steps: the techniques the lesson teaches. Drill steps:
   *  explicit narrowing (techniqueSource = 'explicit'). */
  techniqueIds: string[] | null;
  /** Names for techniqueIds, same order; deleted techniques dropped. */
  techniqueNames: string[];
  /** Practice drills: 'lesson' = the preceding lesson's techniques
   *  first (default), 'none' = the whole skill, 'explicit' = techniqueIds. */
  techniqueSource: 'lesson' | 'none' | 'explicit';
  questionCount: number | null;
  minutes: number | null;
  skipIfCompleted: boolean;
}

export interface EditorLesson {
  id: string;
  title: string;
  status: string;
  kind: string;
  description: string | null;
  /** Skill names this lesson is tagged to. */
  skills: string[];
  taggedToUnit: boolean;
  /** Titles of other units whose syllabus already uses it. */
  otherUnits: string[];
}

export interface EditorTechnique {
  id: string;
  name: string;
  /** "When to use it." */
  description: string;
  section: 'math' | 'reading_writing' | null;
  /** Default applicability: every question in these skills counts. */
  skillCodes: string[];
}

interface UnitInfo {
  /** A curriculum unit, or a section's foundation syllabus. */
  scope: 'unit' | 'section';
  /** Unit id, or the section key for a section syllabus. */
  id: string;
  section: 'math' | 'reading_writing';
  /** Empty for a section syllabus. */
  domainCode: string;
  domainName: string;
  /** Empty for a section syllabus. */
  skillCode: string;
  /** The unit's skill name, or the section name. */
  skillName: string;
  title: string;
  expectedMinutes: number;
  authoredAt: string | null;
}

type StepKind = 'lesson' | 'practice' | 'mixed';

/** The practice form's "Which questions?" answer. lesson = the unit's
 *  skill, the lesson just taught's techniques first (the default);
 *  unit = the whole skill; choose = skills picked by name; techniques =
 *  the unit's skill narrowed to techniques picked here. Mixed sets only
 *  use unit (the domain so far) and choose. */
type QuestionsMode = 'lesson' | 'unit' | 'choose' | 'techniques';

interface FormValues {
  kind: StepKind;
  lessonId: string;
  skipIfCompleted: boolean;
  questionCount: string;
  questions: QuestionsMode;
  skillCodes: string[];
  techniqueIds: string[];
  minutes: string;
}

interface Composer {
  mode: 'add' | 'edit';
  afterStepId: string | null;
  stepId: string | null;
  values: FormValues;
}

const KIND_LABEL: Record<StepKind, string> = { lesson: 'Lesson', practice: 'Practice', mixed: 'Mixed set' };
const SKILL_NAME = new Map(SAT_TAXONOMY.flatMap((d) => d.skills.map((s) => [s.code, s.name] as const)));

function syllabusTarget(unit: UnitInfo) {
  return unit.scope === 'unit' ? { unitId: unit.id } : { section: unit.section };
}

function emptyValues(kind: StepKind, unit: UnitInfo): FormValues {
  return {
    kind,
    lessonId: '',
    skipIfCompleted: true,
    questionCount: '',
    questions: kind === 'practice' ? 'lesson' : 'unit',
    skillCodes: unit.skillCode ? [unit.skillCode] : [],
    techniqueIds: [],
    minutes: '',
  };
}

function valuesFromStep(step: EditorStep, unit: UnitInfo): FormValues {
  const explicit = step.skillCodes && step.skillCodes.length > 0;
  return {
    kind: step.kind === 'lesson' ? 'lesson' : step.role === 'mixed' ? 'mixed' : 'practice',
    lessonId: step.lessonId ?? '',
    skipIfCompleted: step.skipIfCompleted,
    questionCount: step.questionCount == null ? '' : String(step.questionCount),
    questions: explicit
      ? 'choose'
      : step.techniqueSource === 'explicit'
        ? 'techniques'
        : step.role === 'practice' && step.techniqueSource === 'lesson'
          ? 'lesson'
          : 'unit',
    skillCodes: explicit ? step.skillCodes! : unit.skillCode ? [unit.skillCode] : [],
    techniqueIds: step.techniqueSource === 'explicit' ? (step.techniqueIds ?? []) : [],
    minutes: step.minutes == null ? '' : String(step.minutes),
  };
}

function toInput(v: FormValues): StepFormInput {
  if (v.kind === 'lesson') {
    return { kind: 'lesson', lessonId: v.lessonId, skipIfCompleted: v.skipIfCompleted, minutes: v.minutes };
  }
  return {
    kind: 'drill',
    role: v.kind,
    skillCodes: v.questions === 'choose' ? v.skillCodes : null,
    techniqueIds: v.questions === 'techniques' ? v.techniqueIds : [],
    techniqueSource:
      v.kind === 'mixed' ? 'none' : v.questions === 'lesson' ? 'lesson' : v.questions === 'techniques' ? 'explicit' : 'none',
    questionCount: v.questionCount,
    minutes: v.minutes,
  };
}

function toUnitStep(step: EditorStep): UnitStep {
  return {
    id: step.id,
    position: step.position,
    kind: step.kind,
    lessonId: step.lessonId,
    lessonTitle: step.lessonTitle,
    role: step.role,
    skillCodes: step.skillCodes,
    techniqueIds: step.techniqueIds,
    techniqueNames: step.techniqueNames,
    techniqueSource: step.kind === 'drill' ? step.techniqueSource : null,
    questionCount: step.questionCount,
    minutes: step.minutes,
    skipIfCompleted: step.skipIfCompleted,
  };
}

export function UnitEditor({
  unit,
  steps,
  lessons,
  techniques,
  suggestedLabel = 'Tagged to this unit',
}: {
  unit: UnitInfo;
  steps: EditorStep[];
  lessons: EditorLesson[];
  techniques: EditorTechnique[];
  /** Heading for the lessons the picker lists first. */
  suggestedLabel?: string;
}) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  /** Which "add a step here" chooser is open: a step id, 'end', or null. */
  const [chooserAt, setChooserAt] = useState<string | null>(null);

  const preview = useMemo(
    () =>
      unit.scope === 'section'
        ? expandSectionSyllabus({ section: unit.section, expectedMinutes: unit.expectedMinutes }, steps.map(toUnitStep))
        : expandUnitSyllabus(
            { domainCode: unit.domainCode, skillCode: unit.skillCode, expectedMinutes: unit.expectedMinutes },
            steps.map(toUnitStep),
          ),
    [steps, unit],
  );
  const previewMinutes = preview.reduce(
    (n, t) => n + (typeof t.payload.minutes === 'number' ? t.payload.minutes : 0),
    0,
  );

  function run<T extends Record<string, unknown>>(fn: () => Promise<ActionResult<T>>, ok: string) {
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error });
        return;
      }
      setNotice({ kind: 'ok', text: ok });
      setComposer(null);
      setChooserAt(null);
      router.refresh();
    });
  }

  function openAdd(kind: StepKind, afterStepId: string | null) {
    setComposer({ mode: 'add', afterStepId, stepId: null, values: emptyValues(kind, unit) });
    setChooserAt(null);
    setNotice(null);
  }

  function openEdit(step: EditorStep) {
    setComposer({ mode: 'edit', afterStepId: null, stepId: step.id, values: valuesFromStep(step, unit) });
    setChooserAt(null);
    setNotice(null);
  }

  function save() {
    if (!composer) return;
    const input = toInput(composer.values);
    if (composer.mode === 'edit' && composer.stepId) {
      run(() => updateUnitStep({ stepId: composer.stepId!, input }), 'Step saved.');
    } else {
      run(() => addUnitStep({ target: syllabusTarget(unit), input, afterStepId: composer.afterStepId }), 'Step added.');
    }
  }

  async function remove(step: EditorStep) {
    const ok = await confirm({
      title: 'Remove this step?',
      body: 'New plans will no longer include it. Tasks already on students’ plans are not affected.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    run(() => deleteUnitStep({ stepId: step.id }), 'Step removed.');
  }

  async function reset() {
    const ok = await confirm({
      title: 'Start over with the default?',
      body: 'Replaces every step with the default pair: the first published lesson for this skill, then one practice set of 8 questions. The unit is marked as not yet authored.',
      confirmLabel: 'Start over',
      tone: 'danger',
    });
    if (!ok) return;
    run(() => resetUnitSyllabus({ unitId: unit.id }), 'Reset to the default.');
  }

  const composerAnchor = composer?.mode === 'edit' ? composer.stepId : composer?.afterStepId ?? 'end';
  /** The techniques of the lesson step before `index` — what a practice
   *  set narrows to by default — or null with no lesson before it. */
  const lessonTechniquesBefore = (index: number): string[] | null => {
    for (let i = index - 1; i >= 0; i--) if (steps[i].kind === 'lesson') return steps[i].techniqueNames;
    return null;
  };

  return (
    <div style={S.layout}>
      <div style={{ flex: '1 1 480px', minWidth: 0 }}>
        <div style={S.toolbar}>
          <span className={f.muted}>
            {steps.length} step{steps.length === 1 ? '' : 's'}
            {unit.scope === 'unit' ? (
              <>
                {' · '}
                {unit.authoredAt ? (
                  <span style={S.ready}>authored {unit.authoredAt.slice(0, 10)}</span>
                ) : (
                  <span style={S.default}>default — not yet authored</span>
                )}
              </>
            ) : steps.length === 0 ? (
              <> · <span style={S.default}>no foundations yet — plans skip straight to the units</span></>
            ) : null}
          </span>
          {unit.scope === 'unit' && (
            <Button size="sm" variant="secondary" onClick={reset} disabled={pending || steps.length === 0}>
              Start over with the default
            </Button>
          )}
        </div>

        {notice && (
          <p className={notice.kind === 'ok' ? f.ok : f.err} role="status">
            {notice.text}
          </p>
        )}

        {steps.length === 0 && (
          <p className={f.empty}>
            {unit.scope === 'section'
              ? `No foundations for ${unit.skillName} yet. Add the first tool lesson below.`
              : 'This unit has no steps yet. Add its first lesson below.'}
          </p>
        )}

        <ol style={S.cards}>
          {steps.map((step, index) => (
            <li key={step.id} style={S.cardWrap}>
              {composer?.mode === 'edit' && composer.stepId === step.id ? (
                <StepComposer
                  composer={composer}
                  onChange={(values) => setComposer({ ...composer, values })}
                  onSave={save}
                  onCancel={() => setComposer(null)}
                  pending={pending}
                  unit={unit}
                  lessons={lessons}
                  techniques={techniques}
                  suggestedLabel={suggestedLabel}
                  title={`Edit step ${step.position}`}
                />
              ) : (
                <StepCard
                  step={step}
                  unit={unit}
                  precedingLessonTechniques={lessonTechniquesBefore(index)}
                  isFirst={index === 0}
                  isLast={index === steps.length - 1}
                  pending={pending}
                  onMove={(direction) =>
                    run(() => moveUnitStep({ stepId: step.id, direction }), 'Reordered.')
                  }
                  onEdit={() => openEdit(step)}
                  onRemove={() => remove(step)}
                />
              )}

              {/* Insert point after this card. */}
              {composer?.mode === 'add' && composerAnchor === step.id ? (
                <StepComposer
                  composer={composer}
                  onChange={(values) => setComposer({ ...composer, values })}
                  onSave={save}
                  onCancel={() => setComposer(null)}
                  pending={pending}
                  unit={unit}
                  lessons={lessons}
                  techniques={techniques}
                  suggestedLabel={suggestedLabel}
                  title={`New ${KIND_LABEL[composer.values.kind].toLowerCase()} after step ${step.position}`}
                />
              ) : (
                <InsertPoint
                  open={chooserAt === step.id}
                  onOpen={() => setChooserAt(chooserAt === step.id ? null : step.id)}
                  onPick={(kind) => openAdd(kind, step.id)}
                  disabled={pending}
                  compact
                />
              )}
            </li>
          ))}
        </ol>

        {composer?.mode === 'add' && composerAnchor === 'end' ? (
          <StepComposer
            composer={composer}
            onChange={(values) => setComposer({ ...composer, values })}
            onSave={save}
            onCancel={() => setComposer(null)}
            pending={pending}
            unit={unit}
            lessons={lessons}
            techniques={techniques}
            suggestedLabel={suggestedLabel}
            title={`New ${KIND_LABEL[composer.values.kind].toLowerCase()} at the end`}
          />
        ) : (
          <InsertPoint
            open={chooserAt === 'end' || steps.length === 0}
            onOpen={() => setChooserAt(chooserAt === 'end' ? null : 'end')}
            onPick={(kind) => openAdd(kind, null)}
            disabled={pending}
          />
        )}
      </div>

      <aside style={S.preview}>
        <h2 className={a.sectionLabel} style={{ marginTop: 0 }}>What a student will see</h2>
        {preview.length === 0 ? (
          <p className={f.muted} style={{ margin: 0 }}>Nothing yet.</p>
        ) : (
          <ol style={S.previewList}>
            {preview.map((t, i) => (
              <li key={i}>
                <span style={{ fontWeight: 600 }}>{String(t.payload.title ?? '')}</span>
                {typeof t.payload.minutes === 'number' && (
                  <span className={f.muted}> · ~{t.payload.minutes} min</span>
                )}
                {typeof t.payload.why === 'string' && t.payload.why ? (
                  <div className={f.muted} style={{ fontSize: '0.78rem' }}>{t.payload.why}</div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        <p className={f.muted} style={{ marginBottom: 0 }}>
          About {previewMinutes} minutes in total, for a student who has completed none of these lessons. A
          lesson already completed in an earlier unit is skipped; its practice set still runs.
        </p>
      </aside>

      {confirmDialog}
    </div>
  );
}

// ── Cards ─────────────────────────────────────────────────────────

function StepCard({
  step,
  unit,
  precedingLessonTechniques,
  isFirst,
  isLast,
  pending,
  onMove,
  onEdit,
  onRemove,
}: {
  step: EditorStep;
  unit: UnitInfo;
  /** Names of the preceding lesson's techniques; null with no lesson before. */
  precedingLessonTechniques: string[] | null;
  isFirst: boolean;
  isLast: boolean;
  pending: boolean;
  onMove: (direction: 'up' | 'down') => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const kind: StepKind = step.kind === 'lesson' ? 'lesson' : step.role === 'mixed' ? 'mixed' : 'practice';
  const skills =
    step.skillCodes && step.skillCodes.length > 0
      ? step.skillCodes.map((c) => SKILL_NAME.get(c) ?? c).join(', ')
      : null;
  // What a practice set narrows to, in the editor's own words.
  const techniqueNote =
    kind !== 'practice'
      ? ''
      : step.techniqueSource === 'explicit'
        ? step.techniqueNames.length > 0
          ? ` · ${step.techniqueNames.join(', ')} first`
          : ''
        : step.techniqueSource === 'none'
          ? ''
          : precedingLessonTechniques === null
            ? ' · any technique (no lesson before this step)'
            : precedingLessonTechniques.length > 0
              ? ` · ${precedingLessonTechniques.join(', ')} first`
              : ' · any technique (the lesson before it has no techniques yet)';
  return (
    <div style={S.card}>
      <div style={S.cardNum}>{step.position}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={S.cardTitle}>
          <span style={kind === 'lesson' ? S.tagLesson : kind === 'mixed' ? S.tagMixed : S.tagPractice}>{KIND_LABEL[kind]}</span>
          {kind === 'lesson' ? (
            <span>{step.lessonTitle ?? 'Missing lesson'}</span>
          ) : (
            <span>
              {step.questionCount ?? (kind === 'mixed' ? 10 : 8)} questions
              {techniqueNote}
            </span>
          )}
          {kind === 'lesson' && step.lessonStatus && step.lessonStatus !== 'published' && (
            <span style={S.warnTag}>{step.lessonStatus} — students won&rsquo;t get it until it is published</span>
          )}
        </div>
        <div className={f.muted} style={{ marginTop: 2 }}>
          {kind === 'lesson'
            ? step.skipIfCompleted
              ? 'Skipped for a student who already completed it in an earlier unit'
              : 'Always assigned, even if already completed'
            : kind === 'mixed'
              ? skills
                ? `Questions from: ${skills}`
                : unit.scope === 'section'
                  ? `Questions from all of ${unit.skillName}`
                  : `Questions from everything covered so far in ${unit.domainName}`
              : skills
                ? `Questions from: ${skills}`
                : unit.scope === 'section'
                  ? "Questions from the skills the lesson's techniques apply to"
                  : `Questions on ${unit.skillName}`}
          {kind === 'lesson' && step.techniqueNames.length > 0 ? ` · Teaches: ${step.techniqueNames.join(', ')}` : ''}
          {step.minutes != null ? ` · about ${step.minutes} min` : ''}
        </div>
      </div>
      <div style={S.cardActions}>
        <button type="button" style={S.iconBtn} disabled={pending || isFirst} aria-label="Move earlier" title="Move earlier" onClick={() => onMove('up')}>&uarr;</button>
        <button type="button" style={S.iconBtn} disabled={pending || isLast} aria-label="Move later" title="Move later" onClick={() => onMove('down')}>&darr;</button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={onEdit}>Edit</Button>
        <Button size="sm" variant="danger" disabled={pending} onClick={onRemove}>Remove</Button>
      </div>
    </div>
  );
}

function InsertPoint({
  open,
  onOpen,
  onPick,
  disabled,
  compact = false,
}: {
  open: boolean;
  onOpen: () => void;
  onPick: (kind: StepKind) => void;
  disabled: boolean;
  compact?: boolean;
}) {
  if (!open) {
    return (
      <div style={compact ? S.insertCompact : S.insert}>
        <button type="button" style={compact ? S.insertLink : S.insertBtn} onClick={onOpen} disabled={disabled}>
          {compact ? '+ add a step here' : '+ Add a step'}
        </button>
      </div>
    );
  }
  return (
    <div style={S.chooser}>
      <span className={f.muted} style={{ marginRight: 8 }}>Add:</span>
      <Button size="sm" variant="primary" disabled={disabled} onClick={() => onPick('lesson')}>A lesson</Button>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onPick('practice')}>Practice questions</Button>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onPick('mixed')}>A mixed set</Button>
      {!compact ? null : (
        <button type="button" style={S.insertLink} onClick={onOpen} disabled={disabled}>cancel</button>
      )}
    </div>
  );
}

// ── Composer (add / edit) ──────────────────────────────────────────

function StepComposer({
  composer,
  onChange,
  onSave,
  onCancel,
  pending,
  unit,
  lessons,
  techniques,
  suggestedLabel,
  title,
}: {
  composer: Composer;
  onChange: (values: FormValues) => void;
  onSave: () => void;
  onCancel: () => void;
  pending: boolean;
  unit: UnitInfo;
  lessons: EditorLesson[];
  techniques: EditorTechnique[];
  suggestedLabel: string;
  title: string;
}) {
  const v = composer.values;
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => onChange({ ...v, [key]: value });
  const canSave =
    v.kind === 'lesson'
      ? Boolean(v.lessonId)
      : v.questions === 'choose'
        ? v.skillCodes.length > 0
        : v.questions === 'techniques'
          ? v.techniqueIds.length > 0
          : true;

  return (
    <form
      className={f.form}
      style={S.composer}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave();
      }}
    >
      <div style={S.composerHead}>
        <h3 className={a.sectionLabel} style={{ margin: 0 }}>{title}</h3>
        {composer.mode === 'edit' && (
          <select
            className={f.select}
            value={v.kind}
            disabled={pending}
            aria-label="Step type"
            onChange={(e) => onChange({ ...emptyValues(e.target.value as StepKind, unit), minutes: v.minutes })}
          >
            <option value="lesson">Lesson</option>
            <option value="practice">Practice questions</option>
            <option value="mixed">Mixed set</option>
          </select>
        )}
      </div>

      {v.kind === 'lesson' ? (
        <>
          <LessonPicker lessons={lessons} value={v.lessonId} onPick={(id) => set('lessonId', id)} disabled={pending} suggestedLabel={suggestedLabel} />
          <fieldset className={f.fieldset}>
            <legend className={f.legend}>If the student already completed this lesson in an earlier unit</legend>
            <label className={f.row}>
              <input type="radio" name="skip" checked={v.skipIfCompleted} disabled={pending} onChange={() => set('skipIfCompleted', true)} />
              <span>Skip it — go straight to the practice set (recommended)</span>
            </label>
            <label className={f.row}>
              <input type="radio" name="skip" checked={!v.skipIfCompleted} disabled={pending} onChange={() => set('skipIfCompleted', false)} />
              <span>Assign it again anyway</span>
            </label>
          </fieldset>
        </>
      ) : (
        <>
          <div className={f.grid}>
            <label className={f.label}>
              <span className={f.labelText}>How many questions?</span>
              <input
                className={f.inputNarrow}
                type="number"
                min={COUNT_MIN}
                max={COUNT_MAX}
                value={v.questionCount}
                disabled={pending}
                placeholder={v.kind === 'mixed' ? '10' : '8'}
                onChange={(e) => set('questionCount', e.target.value)}
              />
            </label>
          </div>

          <fieldset className={f.fieldset}>
            <legend className={f.legend}>Which questions?</legend>
            {v.kind === 'practice' && (
              <label className={f.row}>
                <input type="radio" name="questions" checked={v.questions === 'lesson'} disabled={pending} onChange={() => set('questions', 'lesson')} />
                <span>
                  Questions for the lesson just taught — its techniques first (recommended)
                  <span className={f.formHint} style={{ display: 'block' }}>
                    {unit.scope === 'section'
                      ? 'Questions from the skills the techniques of the lesson before this step apply to, technique questions first.'
                      : `${unit.skillName} questions solved with the techniques of the lesson before this step come first; the rest of the skill fills the set.`}
                  </span>
                </span>
              </label>
            )}
            <label className={f.row}>
              <input type="radio" name="questions" checked={v.questions === 'unit'} disabled={pending} onChange={() => set('questions', 'unit')} />
              <span>
                {v.kind === 'mixed'
                  ? unit.scope === 'section'
                    ? `Everything in ${unit.skillName} (recommended)`
                    : `Everything covered so far in ${unit.domainName} (automatic — recommended)`
                  : `Any question in ${unit.skillName}`}
              </span>
            </label>
            <label className={f.row}>
              <input type="radio" name="questions" checked={v.questions === 'choose'} disabled={pending} onChange={() => set('questions', 'choose')} />
              <span>Choose the skills myself</span>
            </label>
            {v.questions === 'choose' && (
              <div style={S.skillGroups}>
                {SAT_TAXONOMY.map((d) => (
                  <div key={d.code} style={S.skillGroup}>
                    <div style={S.skillGroupTitle}>{d.name}</div>
                    {d.skills.map((s) => {
                      const checked = v.skillCodes.includes(s.code);
                      return (
                        <label key={s.code} className={f.row} style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={pending}
                            onChange={(e) =>
                              set(
                                'skillCodes',
                                e.target.checked
                                  ? [...v.skillCodes, s.code]
                                  : v.skillCodes.filter((c) => c !== s.code),
                              )
                            }
                          />
                          <span>{s.name}</span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            {v.kind === 'practice' && (
              <label className={f.row}>
                <input type="radio" name="questions" checked={v.questions === 'techniques'} disabled={pending} onChange={() => set('questions', 'techniques')} />
                <span>Specific techniques</span>
              </label>
            )}
            {v.kind === 'practice' && v.questions === 'techniques' && (
              <TechniquePicker
                unit={unit}
                techniques={techniques}
                value={v.techniqueIds}
                onChange={(ids) => set('techniqueIds', ids)}
                disabled={pending}
              />
            )}
          </fieldset>
        </>
      )}

      <label className={f.label} style={{ maxWidth: 260 }}>
        <span className={f.labelText}>Time estimate in minutes <span className={f.muted}>(optional)</span></span>
        <input
          className={f.inputNarrow}
          type="number"
          min={MINUTES_MIN}
          max={MINUTES_MAX}
          value={v.minutes}
          disabled={pending}
          placeholder={String(unit.expectedMinutes)}
          onChange={(e) => set('minutes', e.target.value)}
        />
        <span className={f.formHint}>Shown to the student as &ldquo;about N min&rdquo;. Blank uses the unit&rsquo;s usual time.</span>
      </label>

      <div className={f.actions}>
        <Button type="submit" variant="primary" disabled={pending || !canSave}>
          {pending ? 'Saving…' : composer.mode === 'edit' ? 'Save changes' : 'Add step'}
        </Button>{' '}
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// Explicit technique narrowing for a practice set ("Specific
// techniques"): questions that use the chosen techniques (tagged, or in
// one of a technique's default skills) come first and the rest of the
// skill fills the set. Techniques that already apply to this unit by
// default are listed first; a new technique can be created right here,
// with this unit's skill as its default, so the editor never has to
// leave the syllabus.
function TechniquePicker({
  unit,
  techniques,
  value,
  onChange,
  disabled,
}: {
  unit: UnitInfo;
  techniques: EditorTechnique[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [values, setValues] = useState<TechniqueFormValues>(EMPTY_TECHNIQUE_FORM);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const unitSection = unit.section;

  const ordered = useMemo(() => {
    const rank = (t: EditorTechnique) =>
      unit.skillCode && t.skillCodes.includes(unit.skillCode) ? 0 : !t.section || t.section === unitSection ? 1 : 2;
    return [...techniques].sort((x, y) => rank(x) - rank(y));
  }, [techniques, unit.skillCode, unitSection]);

  function openCreate() {
    setValues({ ...EMPTY_TECHNIQUE_FORM, section: unitSection, skillCodes: unit.skillCode ? [unit.skillCode] : [] });
    setError(null);
    setCreating(true);
  }

  function submitCreate() {
    setError(null);
    startTransition(async () => {
      const res = await createTechnique(values);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onChange([...value, res.data.id]);
      setCreating(false);
      router.refresh();
    });
  }

  return (
    <fieldset className={f.fieldset}>
      <legend className={f.legend}>Which techniques?</legend>
      <p className={f.formHint} style={{ marginTop: 0 }}>
        Questions solved with these techniques come first; the rest of the skill fills the set when there are
        not enough of them.
      </p>
      {ordered.length === 0 && !creating && (
        <p className={f.muted} style={{ margin: '4px 0' }}>No techniques in the catalog yet.</p>
      )}
      {ordered.map((t) => {
        const checked = value.includes(t.id);
        const byDefault = Boolean(unit.skillCode) && t.skillCodes.includes(unit.skillCode);
        return (
          <label key={t.id} className={f.row} style={{ margin: 0 }} title={t.description}>
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled || pending}
              onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((id) => id !== t.id))}
            />
            <span>
              {t.name}
              {byDefault && <span className={f.muted}> · every {unit.skillName} question already counts</span>}
            </span>
          </label>
        );
      })}
      {creating ? (
        <div style={S.inlineCreate}>
          <h4 className={a.sectionLabel} style={{ marginTop: 0 }}>New technique</h4>
          <TechniqueForm
            compact
            values={values}
            onChange={setValues}
            onSubmit={submitCreate}
            onCancel={() => setCreating(false)}
            pending={pending}
            submitLabel="Create and select"
          />
          {error && <p className={f.err} role="alert">{error}</p>}
        </div>
      ) : (
        <button type="button" style={S.insertLink} onClick={openCreate} disabled={disabled}>
          + New technique
        </button>
      )}
    </fieldset>
  );
}

function LessonPicker({
  lessons,
  value,
  onPick,
  disabled,
  suggestedLabel,
}: {
  lessons: EditorLesson[];
  value: string;
  onPick: (id: string) => void;
  disabled: boolean;
  suggestedLabel: string;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = q
    ? lessons.filter(
        (l) =>
          l.title.toLowerCase().includes(q) ||
          (l.description ?? '').toLowerCase().includes(q) ||
          l.skills.some((s) => s.toLowerCase().includes(q)),
      )
    : lessons;
  const suggested = matches.filter((l) => l.taggedToUnit);
  const rest = matches.filter((l) => !l.taggedToUnit);
  const selected = lessons.find((l) => l.id === value) ?? null;

  const Row = ({ l }: { l: EditorLesson }) => (
    <button
      type="button"
      onClick={() => onPick(l.id)}
      disabled={disabled}
      style={{ ...S.lessonRow, ...(l.id === value ? S.lessonRowSelected : null) }}
      aria-pressed={l.id === value}
    >
      <span style={{ fontWeight: 600 }}>
        {l.title}
        {l.status !== 'published' && <span style={S.warnTag}>{l.status}</span>}
        {l.kind === 'foundation' && <span style={S.infoTag}>foundation</span>}
      </span>
      <span className={f.muted} style={{ fontSize: '0.8rem' }}>
        {l.skills.length > 0 ? `Teaches: ${l.skills.join(', ')}` : 'Not tagged to a skill yet'}
        {l.otherUnits.length > 0 ? ` · Also in: ${l.otherUnits.join(', ')}` : ''}
      </span>
    </button>
  );

  return (
    <div>
      <label className={f.label}>
        <span className={f.labelText}>Which lesson?</span>
        <input
          className={f.input}
          type="search"
          placeholder="Search lessons by title or skill…"
          value={query}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {selected && (
        <p className={f.ok} style={{ margin: '0 0 6px' }}>
          Selected: <strong>{selected.title}</strong>
        </p>
      )}
      <div style={S.lessonList}>
        {suggested.length > 0 && (
          <>
            <div style={S.lessonGroup}>{suggestedLabel}</div>
            {suggested.map((l) => <Row key={l.id} l={l} />)}
          </>
        )}
        {rest.length > 0 && (
          <>
            <div style={S.lessonGroup}>{suggested.length > 0 ? 'All other lessons' : 'All lessons'}</div>
            {rest.map((l) => <Row key={l.id} l={l} />)}
          </>
        )}
        {matches.length === 0 && <p className={f.muted} style={{ margin: 8 }}>No lessons match.</p>}
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  // Flex + wrap rather than a fixed two-column grid: on a narrow window
  // the preview drops below the cards instead of squeezing them.
  layout: { display: 'flex', flexWrap: 'wrap', gap: '1.25rem', alignItems: 'flex-start' },
  toolbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '0.75rem' },
  cards: { listStyle: 'none', margin: 0, padding: 0 },
  cardWrap: { margin: 0 },
  card: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    border: '1px solid var(--color-gray-200)',
    borderRadius: 10,
    background: 'var(--color-white)',
  },
  cardNum: {
    flex: '0 0 auto',
    width: 28,
    height: 28,
    borderRadius: 999,
    background: 'var(--color-gray-100)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    fontSize: '0.85rem',
  },
  cardTitle: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: '0.95rem' },
  cardActions: { display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 },
  iconBtn: { border: '1px solid var(--color-gray-300)', background: 'white', borderRadius: 6, cursor: 'pointer', fontSize: '0.8rem', lineHeight: 1, padding: '6px 8px' },
  tagLesson: { padding: '1px 8px', borderRadius: 999, fontSize: '0.7rem', fontWeight: 700, background: 'var(--color-teal-50)', color: 'var(--color-sky-700)' },
  tagPractice: { padding: '1px 8px', borderRadius: 999, fontSize: '0.7rem', fontWeight: 700, background: 'var(--color-amber-100)', color: 'var(--color-amber-800)' },
  tagMixed: { padding: '1px 8px', borderRadius: 999, fontSize: '0.7rem', fontWeight: 700, background: 'var(--color-indigo-100)', color: 'var(--color-indigo-800)' },
  warnTag: { marginLeft: 6, padding: '1px 6px', borderRadius: 999, fontSize: '0.68rem', fontWeight: 700, background: 'var(--color-red-100)', color: 'var(--color-red-800)' },
  infoTag: { marginLeft: 6, padding: '1px 6px', borderRadius: 999, fontSize: '0.68rem', fontWeight: 700, background: 'var(--color-gray-100)', color: 'var(--color-gray-700)' },
  ready: { padding: '1px 8px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 600, background: 'var(--color-green-100)', color: 'var(--color-green-800)' },
  default: { padding: '1px 8px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 600, background: 'var(--color-gray-100)', color: 'var(--color-gray-700)' },
  insert: { padding: '0.75rem 0' },
  insertCompact: { padding: '2px 0 2px 40px' },
  insertBtn: { border: '1px dashed var(--color-gray-400)', background: 'var(--color-gray-50)', borderRadius: 10, padding: '10px 16px', width: '100%', cursor: 'pointer', fontWeight: 600, color: 'var(--color-gray-700)' },
  insertLink: { border: 'none', background: 'none', color: 'var(--color-gray-500)', cursor: 'pointer', fontSize: '0.78rem', padding: '2px 4px' },
  chooser: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '8px 0 8px 40px' },
  composer: { border: '1px solid var(--color-indigo-200)', background: 'var(--color-slate-50)', borderRadius: 10, padding: '0.75rem 1rem', margin: '6px 0' },
  composerHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '0.5rem' },
  inlineCreate: { border: '1px dashed var(--color-indigo-200)', borderRadius: 8, padding: '0.5rem 0.75rem', margin: '6px 0', background: 'var(--color-white)' },
  skillGroups: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.5rem 1rem', marginTop: '0.5rem' },
  skillGroup: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: '0.85rem' },
  skillGroupTitle: { fontWeight: 700, fontSize: '0.78rem', color: 'var(--color-gray-700)', margin: '4px 0 2px' },
  lessonList: { maxHeight: 320, overflowY: 'auto', border: '1px solid var(--color-gray-200)', borderRadius: 8, background: 'var(--color-white)' },
  lessonGroup: { padding: '6px 10px', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--color-gray-500)', background: 'var(--color-gray-50)', position: 'sticky', top: 0 },
  lessonRow: { display: 'flex', flexDirection: 'column', gap: 2, width: '100%', textAlign: 'left', border: 'none', borderBottom: '1px solid var(--color-gray-100)', background: 'white', padding: '8px 10px', cursor: 'pointer', font: 'inherit' },
  lessonRowSelected: { background: 'var(--color-indigo-50)' },
  preview: { flex: '1 1 260px', maxWidth: 320, position: 'sticky', top: '1rem', padding: '0.75rem 1rem', border: '1px solid var(--color-gray-200)', borderRadius: 10, background: 'var(--color-gray-50)', fontSize: '0.88rem' },
  previewList: { margin: '0 0 0.75rem', paddingLeft: '1.2rem', lineHeight: 1.6 },
};
