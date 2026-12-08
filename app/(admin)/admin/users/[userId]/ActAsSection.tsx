// "Sign in as" section of the admin user page: the button, and the
// record of who has signed in as this person (act_as_sessions, which
// only admins can read). See lib/act-as/core.ts.

import { ActAsButton } from '@/lib/act-as/ActAsButton';
import type { ActAsHistoryEntry } from '@/lib/act-as/server';
import { LocalDate } from '@/lib/ui/LocalDate';
import s from '../../../forms.module.css';

const END_LABELS: Record<string, string> = {
  exit: 'exited',
  expired: 'timed out after two hours',
  revoked: 'ended when access was removed',
  replaced: 'ended when they started another session',
  session_lost: 'ended when the login stopped working',
  mismatch: 'ended by a safety check',
};

function minutesBetween(startIso: string, endIso: string): string {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? 'under a minute' : `${minutes} min`;
}

function describe(entry: ActAsHistoryEntry): string {
  if (entry.endedAt) {
    const length = minutesBetween(entry.startedAt, entry.endedAt);
    const how = END_LABELS[entry.endReason ?? ''] ?? 'ended';
    return length ? `${length}, ${how}` : how;
  }
  // Open on paper: live, or abandoned (browser closed) and past its time.
  return entry.inProgress ? 'in progress' : 'timed out after two hours';
}

interface ActAsSectionProps {
  userId: string;
  canStart: boolean;
  isSelf: boolean;
  history: ActAsHistoryEntry[];
}

export function ActAsSection({ userId, canStart, isSelf, history }: ActAsSectionProps) {
  return (
    <div className={s.form}>
      {canStart ? (
        <div className={s.row}>
          <ActAsButton
            targetId={userId}
            label="Sign in as this user"
            returnTo={`/admin/users/${userId}`}
          />
          <span className={s.muted}>
            Opens the app as they see it. What you do there is recorded as theirs. Account
            settings and billing stay closed. Exit brings you back here.
          </span>
        </div>
      ) : (
        <p className={s.muted} style={{ margin: 0 }}>
          {isSelf ? 'This is your own account.' : 'Signing in as this user is not available.'}
        </p>
      )}

      {history.length > 0 && (
        <div>
          <p className={s.muted} style={{ margin: '0 0 4px' }}>
            Recent sessions as this user
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {history.map((entry) => (
              <li key={entry.id}>
                {/* In the admin's own time zone, not the server's. */}
                <LocalDate iso={entry.startedAt} options={{ hour: 'numeric', minute: '2-digit' }} /> ·{' '}
                {entry.actorName} ({entry.actorRole}) ·{' '}
                {describe(entry)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
