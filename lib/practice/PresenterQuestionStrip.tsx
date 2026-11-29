'use client';

import { useEffect, useRef } from 'react';
import { BookmarkIcon, ChevronRightIcon, CorrectIcon, IncorrectIcon, LayersIcon } from '@/lib/ui/icons';
import type { PresenterModeProps } from './PresenterMode';
import s from './PresenterMode.module.css';

type Props = Pick<PresenterModeProps, 'groups' | 'positions' | 'selectedPosition' | 'onSelect' | 'revealed'> & {
  activeModule?: PresenterModeProps['groups'][number];
};

export function PresenterQuestionStrip({ groups, activeModule, positions, selectedPosition, onSelect, revealed }: Props) {
  const stripRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const steppingFromStrip = useRef(false);
  const items = new Map(groups.flatMap(group => group.items.map(item => [Number(item.id), item] as const)));

  const visiblePositions = activeModule ? activeModule.items.map(item => Number(item.id)) : positions;

  useEffect(() => {
    const strip = stripRef.current;
    const current = currentRef.current;
    if (!strip || !current) return;
    const keepVisible = () => current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Crossing a module removes the focused tile before this effect runs.
    if (strip.contains(document.activeElement) || (steppingFromStrip.current && document.activeElement === document.body)) {
      current.focus({ preventScroll: true });
    }
    steppingFromStrip.current = false;
    keepVisible();
    const observer = new ResizeObserver(keepVisible);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [selectedPosition]);

  return (
    <nav aria-label="Question navigation" className={s.questionStrip}>
      {activeModule && (
        <div className={s.modulePicker}>
          <LayersIcon className={s.moduleIcon} size={15} />
          <select
            className={s.moduleSelect}
            aria-label="Test module"
            value={activeModule.key}
            onChange={event => {
              const first = groups.find(group => group.key === event.target.value)?.items[0];
              if (first) onSelect(Number(first.id));
            }}
          >
            {groups.filter(group => group.moduleLabel && group.items.length).map(group => (
              <option key={group.key} value={group.key}>{group.moduleLabel}</option>
            ))}
          </select>
          <ChevronRightIcon className={s.moduleChevron} size={13} />
        </div>
      )}
      <div
        ref={stripRef}
        className={s.stripTrack}
        onKeyDown={event => { steppingFromStrip.current = event.key === 'ArrowLeft' || event.key === 'ArrowRight'; }}
      >
        {visiblePositions.map((position, index) => {
          const item = items.get(position);
          const number = activeModule ? item?.ordinalLabel ?? index + 1 : index + 1;
          const current = position === selectedPosition;
          const label = [
            activeModule?.moduleLabel, `Question ${number}`, item?.status, item?.marked && 'marked for review',
            revealed.has(position) && 'revealed',
          ].filter(Boolean).join(', ');
          return (
            <button
              key={position}
              ref={current ? currentRef : undefined}
              type="button"
              className={s.stripItem}
              data-status={item?.status}
              tabIndex={current ? 0 : -1}
              aria-current={current ? 'step' : undefined}
              aria-label={label}
              title={label}
              onClick={() => onSelect(position)}
            >
              {number}
              {item?.status === 'correct' && <CorrectIcon size={13} className={s.stripCorrect} />}
              {item?.status === 'incorrect' && <IncorrectIcon size={13} className={s.stripWrong} />}
              {item?.marked && <BookmarkIcon filled size={10} className={s.stripBookmark} />}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
