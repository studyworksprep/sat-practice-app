// Client island for the "create a new pack" form on the list page.
// Posts to createPack(), which redirects into the builder on
// success. useActionState surfaces the error message back inline
// when validation fails.

'use client';

import { useActionState, useState } from 'react';
import { createPack } from './actions';
import { TEST_LABEL, type PackTestType } from './pack-shared';
import s from './LessonPacksList.module.css';

export function NewPackForm() {
  const [state, formAction, pending] = useActionState(createPack, null);
  const [testType, setTestType] = useState<PackTestType>('sat');

  return (
    <form action={formAction} className={s.newForm}>
      <div className={s.newFormTop}>
        <label className={s.newFormLabel}>
          <span className={s.newFormLabelText}>Pack name</span>
          <input
            name="name"
            type="text"
            required
            maxLength={200}
            placeholder="e.g. Linear equations warm-up"
            className={s.newFormInput}
            disabled={pending}
          />
        </label>
        <div className={s.newFormLabel}>
          <span className={s.newFormLabelText} id="new-pack-test">Test</span>
          <div className={s.segmented} role="radiogroup" aria-labelledby="new-pack-test">
            {(['sat', 'act'] as const).map((t) => (
              <label key={t} className={testType === t ? s.segOn : undefined}>
                <input
                  type="radio"
                  name="test_type"
                  value={t}
                  checked={testType === t}
                  onChange={() => setTestType(t)}
                  className={s.srInput}
                  disabled={pending}
                />
                {TEST_LABEL[t]}
              </label>
            ))}
          </div>
        </div>
      </div>
      <div className={s.newFormRow}>
        <label className={s.newFormLabel}>
          <span className={s.newFormLabelText}>Description (optional)</span>
          <textarea
            name="description"
            rows={2}
            maxLength={2000}
            placeholder="What this pack is for, prerequisites, etc."
            className={s.newFormTextarea}
            disabled={pending}
          />
        </label>
      </div>
      <div className={s.newFormFooter}>
        <button type="submit" className={s.newFormBtn} disabled={pending}>
          {pending ? 'Creating…' : '+ New pack'}
        </button>
        <span className={s.newFormHint}>
          A pack holds questions from one test. You can switch while it is still empty.
        </span>
        {state && !state.ok && (
          <span className={s.newFormError}>{state.error}</span>
        )}
      </div>
    </form>
  );
}
