'use client';

import { useEffect, useRef } from 'react';
import { BookmarkIcon, CorrectIcon, IncorrectIcon } from '@/lib/ui/icons';
import type { PresenterModeProps } from './PresenterMode';
import s from './PresenterMode.module.css';

type Props = Pick<PresenterModeProps, 'groups' | 'positions' | 'selectedPosition' | 'onSelect' | 'revealed'>;

export function PresenterQuestionStrip({ groups, positions, selectedPosition, onSelect, revealed }: Props) {
  const stripRef = useRef<HTMLElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const items = new Map(groups.flatMap(group => group.items.map(item => [Number(item.id), item] as const)));

  useEffect(() => {
    const strip = stripRef.current;
    const current = currentRef.current;
    if (!strip || !current) return;
    const keepVisible = () => current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (strip.contains(document.activeElement)) current.focus({ preventScroll: true });
    keepVisible();
    const observer = new ResizeObserver(keepVisible);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [selectedPosition]);

  return (
    <nav ref={stripRef} aria-label="Question navigation" className={s.questionStrip}>
      {positions.map((position, index) => {
        const item = items.get(position);
        const current = position === selectedPosition;
        const label = [
          `Question ${index + 1}`, item?.status, item?.marked && 'marked for review',
          revealed.has(position) && 'revealed',
        ].filter(Boolean).join(', ');
        return (
          <button
            key={position}
            ref={current ? currentRef : undefined}
            type="button"
            className={s.stripItem}
            tabIndex={current ? 0 : -1}
            aria-current={current ? 'step' : undefined}
            aria-label={label}
            title={label}
            onClick={() => onSelect(position)}
          >
            {index + 1}
            {item?.status === 'correct' && <CorrectIcon size={13} className={s.stripCorrect} />}
            {item?.status === 'incorrect' && <IncorrectIcon size={13} className={s.stripWrong} />}
            {item?.marked && <BookmarkIcon filled size={10} className={s.stripBookmark} />}
          </button>
        );
      })}
    </nav>
  );
}
