'use client';

// Lesson preview for managers and admins. Opens in review mode, so every
// slide can be browsed with answers shown and nothing answered, the same
// way managers preview published lessons. "Try as student" restarts the
// lesson with the real question, Desmos and branching behavior so authors
// can still test it. No progress callbacks are passed: nothing is saved.
//
// This is presentation only. The host page or editor decides who gets it;
// teachers and students keep the gated LessonSlideshow.

import { useState } from 'react';
import { Button } from './Button';
import { LessonSlideshow } from './LessonSlideshow';
import s from './StaffLessonPreview.module.css';

type PreviewBlock = {
  id?: string;
  block_type?: string;
  sort_order?: number;
  content?: unknown;
};

type SlideshowProps = {
  blocks: PreviewBlock[];
  questionLinkHref: null;
  showCompleteButton: boolean;
  reviewMode: boolean;
  debugMode?: boolean;
  calculatorStoragePrefix?: string;
};

// LessonSlideshow is untyped JS (its `blocks` default makes TS infer
// never[]); alias it with the props passed here.
const Slideshow = LessonSlideshow as unknown as (props: SlideshowProps) => React.ReactElement;

export function StaffLessonPreview({
  blocks,
  debugMode,
  calculatorStoragePrefix,
}: Pick<SlideshowProps, 'blocks' | 'debugMode' | 'calculatorStoragePrefix'>) {
  const [mode, setMode] = useState<'browse' | 'student'>('browse');
  const browsing = mode === 'browse';

  return (
    <div>
      <div className={s.bar}>
        <div className={s.modes} role="group" aria-label="Preview mode">
          <Button type="button" size="sm" variant={browsing ? 'primary' : 'secondary'} aria-pressed={browsing} onClick={() => setMode('browse')}>
            Browse slides
          </Button>
          <Button type="button" size="sm" variant={browsing ? 'secondary' : 'primary'} aria-pressed={!browsing} onClick={() => setMode('student')}>
            Try as student
          </Button>
        </div>
        <p className={s.hint}>
          {browsing
            ? 'Answers and feedback are shown. No answers required.'
            : 'Questions work as they do for students. Nothing you answer is saved.'}
        </p>
      </div>
      {/* Remount on a mode change so answers and branches start clean. */}
      <Slideshow
        key={mode}
        blocks={blocks}
        questionLinkHref={null}
        showCompleteButton={false}
        reviewMode={browsing}
        debugMode={debugMode}
        calculatorStoragePrefix={calculatorStoragePrefix}
      />
    </div>
  );
}
