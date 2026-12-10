// Archive / Unarchive trigger for an assignment list row. Lives
// outside the row's main <Link> click target so a click here
// doesn't navigate into the assignment detail page.
//
// Wraps a <form action={archiveAssignment}> rather than a custom
// fetch so the action runs through the standard Server Action
// pipeline — same auth, same revalidation, same Sentry capture as
// every other tutor-side mutation.

'use client';

import { useTransition } from 'react';
import { assignmentArchiveCopy } from './helpers';
import { archiveAssignment } from './[id]/actions';
import s from './AssignmentsList.module.css';

/**
 * @param {object} props
 * @param {string} props.assignmentId
 * @param {boolean} props.archived — current state. Drives label.
 * @param {number} props.studentCount
 */
export function ArchiveButton({ assignmentId, archived, studentCount }) {
  const [pending, startTransition] = useTransition();
  const { accessibleLabel, notice } = assignmentArchiveCopy(studentCount, archived);

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const formData = new FormData();
    formData.set('assignment_id', assignmentId);
    formData.set('archive', archived ? 'false' : 'true');
    startTransition(async () => {
      await archiveAssignment(null, formData);
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className={s.archiveBtn}
      title={notice ?? (archived ? 'Show on the student’s assignment list again' : 'Hide from the student’s assignment list')}
      aria-label={accessibleLabel}
    >
      {pending ? '…' : archived ? 'Restore' : 'Archive'}
    </button>
  );
}
