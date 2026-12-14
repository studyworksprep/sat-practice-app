// Client pieces of the Assignments list: the shell around the toolbar
// and cards (selection + navigation state), each card's checkbox and
// buttons (Mark reviewed, Archive), and the bar that acts on several
// selected assignments at once. The cards themselves stay server-
// rendered (page.js); these sit beside each card's <Link> so a click
// here never navigates.
//
// Navigation (search, sort, pages) runs in the shell's transition, so
// the list dims and the pager says "Loading…" the moment a page button
// is pressed instead of sitting still until the server answers. Once
// the new page arrives, the list's top is brought into view.

'use client';

import { createContext, useContext, useEffect, useRef, useState, useTransition } from 'react';
import type { ReactNode, TransitionStartFunction } from 'react';
import { useRouter } from 'next/navigation';
import { setAssignmentReviewed } from '@/lib/tutor/review-actions';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { applyAssignmentListAction, type ListActionOp } from './list-actions';
import { assignmentArchiveCopy } from './helpers';
import s from './AssignmentsList.module.css';

type Section = 'active' | 'reviewed' | 'archived';

interface ShellContext {
  section: Section;
  selected: ReadonlySet<string>;
  toggle: (id: string) => void;
  navPending: boolean;
  startNav: TransitionStartFunction;
}

const Ctx = createContext<ShellContext | null>(null);

export function useListShell(): ShellContext | null {
  return useContext(Ctx);
}

const OP_DONE: Record<ListActionOp, string> = {
  review: 'Marked reviewed',
  unreview: 'Marked not reviewed',
  archive: 'Archived',
  restore: 'Restored',
};

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function AssignmentListShell({ section, page, pageIds, children }: {
  section: Section;
  page: number;
  pageIds: string[];
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [navPending, startNav] = useTransition();
  const [actionPending, startAction] = useTransition();
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const router = useRouter();
  const top = useRef<HTMLDivElement>(null);
  const lastPage = useRef(page);

  // A new page of results: bring the list's top into view if the pager
  // the tutor pressed left it above the window.
  useEffect(() => {
    if (lastPage.current === page) return;
    lastPage.current = page;
    const el = top.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, [page]);

  // Ids that are no longer on the page (a new page, a search, or rows
  // that moved section after an action) drop out of the selection.
  const pageKey = pageIds.join(',');
  const [seenKey, setSeenKey] = useState(pageKey);
  if (seenKey !== pageKey) {
    setSeenKey(pageKey);
    setSelected((prev) => new Set([...prev].filter((id) => pageIds.includes(id))));
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function run(op: ListActionOp, ids: string[], studentId?: string) {
    setNotice(null);
    startAction(async () => {
      try {
        if (studentId && ids.length === 1 && (op === 'review' || op === 'unreview')) {
          const result = await setAssignmentReviewed({ assignmentId: ids[0], studentId, reviewed: op === 'review' });
          if (!result.ok) { setNotice({ tone: 'err', text: result.error }); return; }
          setNotice({ tone: 'ok', text: `${OP_DONE[op]}.` });
        } else {
          const result = await applyAssignmentListAction({ op, assignmentIds: ids });
          if (!result.ok) { setNotice({ tone: 'err', text: result.error }); return; }
          const summary = result.data;
          const { count } = summary;
          const failed = 'failed' in summary ? summary.failed : 0;
          const amount = 'skipped' in summary
            ? `${count} student ${count === 1 ? 'copy' : 'copies'}`
            : plural(count, 'assignment');
          const parts = [`${OP_DONE[op]} ${amount}.`];
          if ('skipped' in summary) {
            if (summary.skipped) parts.push(`${summary.skipped} unfinished skipped.`);
            if (summary.unchanged) parts.push(`${summary.unchanged} already up to date.`);
          }
          if (failed) parts.push(`${failed} couldn’t be confirmed.`);
          setNotice({ tone: failed ? 'err' : 'ok', text: parts.join(' ') });
        }
        setSelected(new Set());
        router.refresh();
      } catch {
        setNotice({ tone: 'err', text: 'Could not confirm all changes. Refresh and check before retrying.' });
        router.refresh();
      }
    });
  }

  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const count = selected.size;

  return (
    <Ctx.Provider value={{ section, selected, toggle, navPending, startNav }}>
      <ActionRunner.Provider value={{ run, pending: actionPending }}>
        <div ref={top} className={s.listShell} aria-busy={navPending || actionPending}>
          {children}
          {(count > 0 || notice) && (
            <div className={s.bulkBar} role="region" aria-label="Selected assignments">
              {count > 0 ? (
                <>
                  <span className={s.bulkCount}>{count} selected</span>
                  <button type="button" className={s.bulkLink}
                    onClick={() => setSelected(allOnPage ? new Set() : new Set(pageIds))}>
                    {allOnPage ? 'Clear' : `Select all ${pageIds.length} on this page`}
                  </button>
                  <span className={s.bulkSpacer} />
                  {section === 'active' && (
                    <button type="button" className={s.bulkBtnReview} disabled={actionPending}
                      onClick={() => run('review', [...selected])}>Mark finished work reviewed</button>
                  )}
                  {section === 'reviewed' && (
                    <button type="button" className={s.bulkBtn} disabled={actionPending}
                      onClick={() => run('unreview', [...selected])}>Mark not reviewed</button>
                  )}
                  <button type="button" className={s.bulkBtn} disabled={actionPending}
                    onClick={() => run(section === 'archived' ? 'restore' : 'archive', [...selected])}>
                    {section === 'archived' ? 'Restore' : 'Archive'}
                  </button>
                  {actionPending && <span className={s.bulkStatus} role="status">Saving…</span>}
                </>
              ) : null}
              {notice && (
                <>
                  <span role={notice.tone === 'err' ? 'alert' : 'status'} className={notice.tone === 'ok' ? s.bulkOk : s.bulkErr}>{notice.text}</span>
                  <span className={s.bulkSpacer} />
                  <button type="button" className={s.bulkLink} onClick={() => setNotice(null)}>Dismiss</button>
                </>
              )}
            </div>
          )}
        </div>
      </ActionRunner.Provider>
    </Ctx.Provider>
  );
}

const ActionRunner = createContext<{ run: (op: ListActionOp, ids: string[], studentId?: string) => void; pending: boolean } | null>(null);

/** The checkbox and buttons beside one assignment card. */
export function RowControls({ assignmentId, studentCount, completedCount, reviewedCount, studentId, title }: {
  assignmentId: string;
  studentCount: number;
  completedCount: number;
  studentId?: string;
  reviewedCount: number;
  title: string;
}) {
  const shell = useContext(Ctx);
  const runner = useContext(ActionRunner);
  const [confirm, confirmDialog] = useConfirm();
  const [pendingOp, setPendingOp] = useState<ListActionOp | null>(null);
  if (!shell || !runner) return null;
  const { section, selected, toggle } = shell;
  const archived = section === 'archived';
  const { accessibleLabel, notice } = assignmentArchiveCopy(studentCount, archived);
  const busy = runner.pending;
  const individual = studentCount === 1 ? studentId : undefined;

  async function act(op: ListActionOp) {
    if (op === 'review' && individual && completedCount === 0) {
      const accepted = await confirm({
        title: 'Mark unfinished work reviewed?',
        body: 'This stops overdue reminders for this assignment. It stays open for the student and remains in Active until completion or archiving.',
        confirmLabel: 'Mark reviewed',
      });
      if (!accepted) return;
    }
    setPendingOp(op);
    runner!.run(op, [assignmentId], individual);
  }

  const reviewOp: ListActionOp | null = archived ? null
    : section === 'reviewed' || (individual && reviewedCount > 0) ? 'unreview'
    : individual || completedCount > 0 ? 'review' : null;
  const partly = section === 'active' && reviewedCount > 0 && reviewedCount < studentCount;

  return (
    <>
      {confirmDialog}
      <label className={s.rowCheck}>
        <input
          type="checkbox"
          checked={selected.has(assignmentId)}
          onChange={() => toggle(assignmentId)}
          aria-label={`Select ${title}`}
        />
      </label>
      <div className={s.rowButtons}>
        {reviewOp && studentCount > 0 && (
          <button
            type="button"
            className={reviewOp === 'review' ? s.reviewBtn : s.archiveBtn}
            disabled={busy}
            onClick={() => act(reviewOp)}
            title={reviewOp === 'review'
              ? (studentCount > 1
                ? `Marks reviewed for every student who finished${partly ? ` (${reviewedCount} of ${studentCount} already are)` : ''}`
                : 'Marks this student’s work reviewed')
              : 'Clear the review mark'}
          >
            {busy && pendingOp === reviewOp ? 'Saving…' : reviewOp === 'review' ? 'Mark reviewed' : 'Mark not reviewed'}
          </button>
        )}
        <button
          type="button"
          className={s.archiveBtn}
          disabled={busy}
          onClick={() => act(archived ? 'restore' : 'archive')}
          title={notice ?? (archived ? 'Show on the student’s assignment list again' : 'Hide from the student’s assignment list')}
          aria-label={accessibleLabel}
        >
          {busy && (pendingOp === 'archive' || pendingOp === 'restore') ? 'Saving…' : archived ? 'Restore' : 'Archive'}
        </button>
      </div>
    </>
  );
}
