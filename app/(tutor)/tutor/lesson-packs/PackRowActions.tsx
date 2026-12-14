// Per-pack actions on the lesson-pack list: Assign, Duplicate, Delete.
// They sit beside the card link (the click target for opening the
// builder) rather than inside it, so no click handling has to fight
// the surrounding <Link>.

'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { deletePack, duplicatePack } from './actions';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import s from './LessonPacksList.module.css';

export function PackRowActions({
  packId,
  packName,
  canAssign,
}: {
  packId: string;
  packName: string;
  canAssign: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  function onDuplicate() {
    setError(null);
    startTransition(async () => {
      const res = await duplicatePack(packId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(`/tutor/lesson-packs/${res.data.id}`);
    });
  }

  async function onDelete() {
    const ok = await confirm({
      title: `Delete "${packName}"?`,
      body: 'This removes the pack and its question list. Students who were assigned this pack are not affected.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await deletePack(packId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className={s.rowActions}>
      {canAssign ? (
        <Link href={`/tutor/assignments/new?pack=${packId}`} className={`${s.rowBtn} ${s.rowBtnPrimary}`}>
          Assign
        </Link>
      ) : (
        <span className={`${s.rowBtn} ${s.rowBtnDisabled}`} title="Add questions before assigning">
          Assign
        </span>
      )}
      <button type="button" onClick={onDuplicate} disabled={pending} className={s.rowBtn}>
        Duplicate
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={pending}
        className={`${s.rowBtn} ${s.rowBtnDanger}`}
        aria-label={`Delete ${packName}`}
      >
        Delete
      </button>
      {error && <span className={s.rowError} role="alert">{error}</span>}
      {confirmDialog}
    </div>
  );
}
