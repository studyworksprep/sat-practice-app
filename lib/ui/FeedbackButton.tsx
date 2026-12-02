'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FEEDBACK_CATEGORIES, MAX_DESCRIPTION, type FeedbackCategory } from '@/lib/feedback/report';
import { Button } from './Button';
import { FeedbackIcon } from './icons';
import s from './FeedbackButton.module.css';

interface ReportContext {
  pagePath: string;
  viewport: string;
  submissionKey: string;
}

export function FeedbackButton({ className, labelClassName }: {
  className: string;
  labelClassName?: string;
}) {
  const [context, setContext] = useState<ReportContext | null>(null);

  function open() {
    setContext({
      pagePath: window.location.pathname,
      viewport: `${window.innerWidth} × ${window.innerHeight}`,
      submissionKey: crypto.randomUUID(),
    });
  }

  return (
    <>
      <button type="button" className={className} aria-label="Send feedback" aria-haspopup="dialog"
        title="Send feedback" onClick={open}>
        <FeedbackIcon size={20} />
        <span className={labelClassName}>Send feedback</span>
      </button>
      {context && <FeedbackDialog context={context} onClose={() => setContext(null)} />}
    </>
  );
}

function FeedbackDialog({ context, onClose }: { context: ReportContext; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [description, setDescription] = useState('');
  const [state, setState] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== 'editing' || !description.trim()) return;
    setError('');
    setState('sending');
    try {
      const response = await fetch('/api/teacher/feedback', {
        method: 'POST',
        signal: AbortSignal.timeout(25_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, description, ...context }),
      });
      const result = await response.json();
      if (!response.ok || result?.ok !== true) {
        setError(response.status === 401
          ? 'Your session expired. Sign in again to send your feedback.'
          : result?.error || 'Your feedback could not be saved. Please try again.');
        setState('editing');
        return;
      }
      setState('sent');
    } catch {
      setError('We couldn’t confirm delivery. You can send this report again.');
      setState('editing');
    }
  }

  return (
    <dialog ref={dialog} className={s.dialog} aria-labelledby="feedback-heading"
      onClose={onClose}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { if (state === 'sending') event.preventDefault(); }}>
      {state === 'sent' ? (
        <div className={s.panel}>
          <h2 id="feedback-heading" role="status">Feedback sent</h2>
          <p>The Studyworks team has received your {category === 'bug' ? 'bug report' : 'feature request'}.</p>
          <div className={s.actions}>
            <Button autoFocus onClick={() => dialog.current?.close()}>Done</Button>
          </div>
        </div>
      ) : (
        <form className={s.panel} onSubmit={submit}>
          <h2 id="feedback-heading">Send feedback</h2>
          <fieldset className={s.choices} disabled={state === 'sending'}>
            <legend>Feedback type</legend>
            {(Object.keys(FEEDBACK_CATEGORIES) as FeedbackCategory[]).map(value => (
              <label key={value}>
                <input type="radio" name="feedback-type" value={value} checked={category === value}
                  onChange={() => setCategory(value)} />
                {FEEDBACK_CATEGORIES[value]}
              </label>
            ))}
          </fieldset>
          <label className={s.field}>
            {category === 'bug' ? 'What went wrong?' : 'What would you like to do?'}
            <textarea required rows={5} maxLength={MAX_DESCRIPTION} value={description}
              readOnly={state === 'sending'} onChange={event => setDescription(event.target.value)}
              placeholder={category === 'bug'
                ? 'Describe what you tried, what you expected, and what happened.'
                : 'Describe your idea and how it would help you teach.'} />
          </label>
          <div className={s.context}>
            <strong>Page</strong> <code>{context.pagePath}</code>
            <p>Your account, browser, and window size are included automatically.</p>
          </div>
          {error && <p role="alert" className={s.error}>{error}</p>}
          <div className={s.actions}>
            <Button variant="secondary" onClick={() => dialog.current?.close()} disabled={state === 'sending'}>Cancel</Button>
            <Button type="submit" disabled={state === 'sending' || !description.trim()}>
              {state === 'sending' ? 'Sending…' : 'Send feedback'}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
