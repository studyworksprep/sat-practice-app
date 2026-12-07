'use client';

import { useActionState } from 'react';
import { deleteStudentAssignment } from './actions';
import s from './AssignmentDetail.module.css';

export function DeleteStudentAssignmentButton({ assignmentId, studentId, studentName }: {
  assignmentId: string;
  studentId: string;
  studentName: string;
}) {
  const [state, action, pending] = useActionState(deleteStudentAssignment, null);

  return (
    <form
      action={action}
      className={s.deleteAssignmentForm}
      onSubmit={(event) => {
        if (!window.confirm(`Delete this assignment for ${studentName}?`)) event.preventDefault();
      }}
    >
      <input type="hidden" name="assignment_id" value={assignmentId} />
      <input type="hidden" name="student_id" value={studentId} />
      <button
        type="submit"
        className={s.deleteAssignmentButton}
        disabled={pending || state?.ok}
        aria-label={`Delete assignment for ${studentName}`}
      >
        {pending ? 'Deleting…' : 'Delete assignment'}
      </button>
      {state?.ok === false && <span role="alert" className={s.deleteAssignmentError}>{state.error}</span>}
    </form>
  );
}
