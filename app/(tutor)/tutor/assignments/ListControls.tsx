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

  function run(op: ListActionOp, ids: string[]) {
    setNotice(null);
    startAction(async () => {
      const res = await applyAssignmentListAction({ op, assignmentIds: ids });
      if (!res.ok) { setNotice({ tone: 'err', text: res.error }); return; }
      const { assignments, failed } = res.data;
      setNotice({
        tone: failed > 0 ? 'err' : 'ok',
        text: `${OP_DONE[op]} ${plural(assignments, 'assignment')}.${failed > 0 ? ` ${failed} couldn’t be changed.` : ''}`,
      });
      setSelected(new Set());
      router.refresh();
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
                      onClick={() => run('review', [...selected])}>Mark reviewed</button>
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
              {notice && count === 0 && (
                <>
                  <span role="status" className={notice.tone === 'ok' ? s.bulkOk : s.bulkErr}>{notice.text}</span>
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

const ActionRunner = createContext<{ run: (op: ListActionOp, ids: string[]) => void; pending: boolean } | null>(null);

/** The checkbox and buttons beside one assignment card. */
export function RowControls({ assignmentId, studentCount, reviewedCount, title }: {
  assignmentId: string;
  studentCount: number;
  reviewedCount: number;
  title: string;
}) {
  const shell = useContext(Ctx);
  const runner = useContext(ActionRunner);
  const [pendingOp, setPendingOp] = useState<ListActionOp | null>(null);
  if (!shell || !runner) return null;
  const { section, selected, toggle } = shell;
  const archived = section === 'archived';
  const { accessibleLabel, notice } = assignmentArchiveCopy(studentCount, archived);
  const busy = runner.pending && pendingOp != null;

  function act(op: ListActionOp) {
    setPendingOp(op);
    runner!.run(op, [assignmentId]);
  }

  const reviewOp: ListActionOp | null = section === 'active' ? 'review' : section === 'reviewed' ? 'unreview' : null;
  const partly = section === 'active' && reviewedCount > 0 && reviewedCount < studentCount;

  return (
    <>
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
              : 'Moves it back to Active'}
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
