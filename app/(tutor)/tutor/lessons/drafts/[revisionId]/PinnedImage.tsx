// A picture that stays beside the slide while students work on it, for
// a diagram or table several slides refer to. Tutors upload the picture
// here; it is stored as content.figure, the same field the advanced
// editor's "Pinned figure" section writes.

'use client';

import { useRef, useState } from 'react';
import { Button } from '@/lib/ui/Button';
import { uploadFigure } from '@/lib/content/upload-figure-client';
import type { Content } from './block-kinds';
import s from './LessonBuilder.module.css';

export function PinnedImage({ content, onChange }: { content: Content; onChange: (next: Content) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const raw = content.figure;
  const figure: Content = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Content) : {};
  const src = typeof figure.src === 'string' ? figure.src : '';

  function patch(next: Content) {
    const merged = { ...figure, ...next };
    if (typeof merged.caption === 'string' && !merged.caption.trim()) delete merged.caption;
    onChange({ ...content, figure: merged });
  }

  function remove() {
    const next = { ...content };
    delete next.figure;
    onChange(next);
  }

  async function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      patch({ src: await uploadFigure(file) });
    } catch {
      setError('The picture could not be uploaded. Check your connection and try again.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <details className={s.extraControls}>
      <summary>Picture beside this slide <span className={s.optional}>{src ? 'added' : 'none'}</span></summary>
      <div className={s.extraFields}>
        <p className={s.hint}>
          The picture stays next to the slide while students read and answer, so they don’t have to scroll back to it.
          To keep a diagram in view across several slides, add the same picture to each of them.
        </p>
        {src && (
          <div className={s.figurePreview}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={typeof figure.alt === 'string' ? figure.alt : ''} />
          </div>
        )}
        <div className={s.assistActions}>
          <Button type="button" size="sm" variant={src ? 'secondary' : 'primary'} disabled={uploading} onClick={() => picker.current?.click()}>
            {uploading ? 'Uploading…' : src ? 'Choose a different picture' : 'Choose a picture'}
          </Button>
          {raw != null && (
            <Button type="button" size="sm" variant="remove" onClick={remove}>Remove picture</Button>
          )}
          <input ref={picker} type="file" accept="image/*" hidden onChange={pick} />
        </div>
        {error && <p className={s.assistError} role="alert">{error}</p>}
        {raw != null && (
          <>
            <label className={s.field}>
              <span className={s.fieldLabel}>Describe the picture</span>
              <input
                className={s.input}
                type="text"
                value={typeof figure.alt === 'string' ? figure.alt : ''}
                placeholder="Two similar triangles that share an angle"
                onChange={(e) => patch({ alt: e.target.value })}
              />
              <span className={s.hint}>Read aloud to students who use a screen reader, so say what the picture shows.</span>
            </label>
            <label className={s.field}>
              <span className={s.fieldLabel}>Caption under the picture <span className={s.optional}>optional</span></span>
              <input
                className={s.input}
                type="text"
                value={typeof figure.caption === 'string' ? figure.caption : ''}
                onChange={(e) => patch({ caption: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
    </details>
  );
}
