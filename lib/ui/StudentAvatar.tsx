// StudentAvatar — a student's initials in a tinted circle. The tint is
// picked from the student's id, so a student keeps one color on every
// tutor surface (dashboard, roster).
//
// Usage: <StudentAvatar id={st.id} name="Maya Thompson" />

import s from './StudentAvatar.module.css';

const TONES = ['navy', 'cyan', 'violet', 'gold', 'math', 'pink'] as const;

function toneFor(id: string): (typeof TONES)[number] {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return TONES[Math.abs(h) % TONES.length];
}

export function initialsOf(name: string): string {
  const parts = name.replace(/@.*/, '').split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

export function StudentAvatar({ id, name, size = 'md', className }: {
  id: string; name: string; size?: 'sm' | 'md' | 'lg'; className?: string;
}) {
  const cls = [s.avatar, s[`tone_${toneFor(id)}`], s[`size_${size}`], className].filter(Boolean).join(' ');
  return <span className={cls} aria-hidden="true">{initialsOf(name)}</span>;
}
