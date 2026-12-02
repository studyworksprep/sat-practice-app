'use client';

// A timestamp's calendar date in the viewer's own time zone. Server
// Components format in the server's zone (UTC on Vercel), so a test
// finished at 8:40 pm Eastern on Nov 30 printed "Dec 1". This renders
// the server's text first and swaps in the local date after mount.
// For timestamps only — calendar-date fields use formatCalendarDate.

import { useEffect, useState } from 'react';
import { formatDate } from '@/lib/formatters';

export function LocalDate({ iso, options }: { iso: string | null; options?: Intl.DateTimeFormatOptions }) {
  const key = JSON.stringify(options ?? {});
  const [text, setText] = useState(() => formatDate(iso, options));
  useEffect(() => {
    setText(formatDate(iso, JSON.parse(key)));
  }, [iso, key]);
  if (!iso) return null;
  return <time dateTime={iso}>{text}</time>;
}
