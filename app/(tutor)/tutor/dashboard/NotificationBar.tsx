'use client';

import { useActionState } from 'react';
import { ChevronRightIcon, InboxIcon } from '@/lib/ui/icons';
import type { TutorNotification } from '@/lib/tutor/dashboard-notifications';
import { openTutorNotification } from './notification-actions';
import s from './Dashboard.module.css';

export function NotificationBar({ notifications }: { notifications: TutorNotification[] }) {
  const hasNotifications = notifications.length > 0;

  return (
    <section
      className={hasNotifications ? `${s.notifications} ${s.notificationsOpen}` : s.notifications}
      aria-labelledby="tutor-notifications-heading"
    >
      <h2 id="tutor-notifications-heading" className={s.notificationsHeading}>
        <InboxIcon size={17} aria-hidden="true" />
        {hasNotifications ? `Notifications · ${notifications.length} new` : 'Notifications'}
      </h2>
      {hasNotifications && (
        <ul className={s.notificationList}>
          {notifications.map((notification) => (
            <li
              key={`${notification.kind}:${notification.subject_id}:${notification.occurred_at}`}
              className={s.notificationRow}
            >
              <NotificationLink notification={notification} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NotificationLink({ notification }: { notification: TutorNotification }) {
  const [state, submit, pending] = useActionState(openTutorNotification, null);
  const isStudent = notification.kind === 'student';

  return (
    <form action={submit}>
      <input type="hidden" name="kind" value={notification.kind} />
      <input type="hidden" name="subject_id" value={notification.subject_id} />
      <input type="hidden" name="occurred_at" value={notification.occurred_at} />
      <button type="submit" className={s.notificationLink} disabled={pending}>
        <span className={s.notificationText}>
          <span className={s.notificationTitle}>
            {isStudent ? 'You have a new student' : 'You have a new assignment'}
          </span>
          <span className={s.notificationDetail}>{notification.label}</span>
        </span>
        <span className={s.notificationAction}>
          {pending ? 'Opening…' : isStudent ? 'Open student' : 'Open assignment'}
          <ChevronRightIcon size={14} className={s.notificationChevron} aria-hidden="true" />
        </span>
      </button>
      {state?.error && <p className={s.notificationError} role="alert">{state.error}</p>}
    </form>
  );
}
