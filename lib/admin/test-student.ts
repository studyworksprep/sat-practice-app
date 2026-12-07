export const scenarios = [
  { id: 'fortnight', name: 'Two weeks of practice', count: 60, math: 70, rw: 80, days: 14 },
  { id: 'struggling', name: 'Struggling student', count: 80, math: 35, rw: 50, days: 28 },
  { id: 'strong', name: 'High performer', count: 200, math: 94, rw: 90, days: 56 },
  { id: 'exam', name: 'Test in seven days', count: 300, math: 84, rw: 88, days: 84 },
] as const;

export const resets = {
  new: ['Brand-new student', 'Runs the full reset and switches to self-study. The dashboard will open onboarding. Tutor links, access and assignments stay in place.'],
  full: ['Full reset', 'Clears intake, goals, study plans, lessons, practice, notes, flashcards, reviews, test attempts, registrations and official scores. Reopens assignments. Keeps the login, tutor and class links, access and current simulation.'],
  onboarding: ['Onboarding only', 'Clears intake answers, target score and test date. Reset any active or draft plan first. Prior practice or a tutor can still prevent automatic onboarding.'],
  plan: ['Study plan only', 'Deletes all study plans and their tasks, including drafts and past plans. Keeps intake answers, assignments and practice history.'],
  practice: ['SAT practice history', 'Removes SAT practice sessions and answers identified as practice, including generated data. Keeps assignments, review answers, tests, ACT and older answers without a recorded context.'],
  assignments: ['Assignments only', 'Removes this student from all assignments and removes their linked plan tasks. Keeps previous answers, sessions, shared assignments and other students’ work.'],
  unseed: ['Generated practice only', 'Removes SAT practice presets only. Keeps simulated assignments, practice tests and any test date you set.'],
} as const;

export type Reset = keyof typeof resets;
export type Operation = Reset | 'seed' | 'mode';
export type Experience = 'normal' | 'self' | 'tutor';
export const experiences = { normal: 'Use actual relationships', self: 'Self-study', tutor: 'Tutor-managed' };

export function daysBefore(iso: string, days: number) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function validDate(iso: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(iso))
    && daysBefore(iso, 0) === iso;
}

type Command = { ok: true; action: Operation; confirm: string; options: Record<string, number | string | boolean> }
  | { ok: false; error: string };

export function readTestCommand(fd: FormData, today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York',
}).format(new Date())): Command {
  const field = (key: string) => String(fd.get(key) ?? '').trim();
  const action = field('operation');
  const confirm = field('confirm');
  if (action === 'mode') {
    const mode = field('mode');
    if (!Object.hasOwn(experiences, mode)) return { ok: false, error: 'Choose a student experience.' };
    return { ok: true, action, confirm: '', options: { mode } };
  }
  if (!confirm) return { ok: false, error: 'Enter the student email to confirm.' };
  if (Object.hasOwn(resets, action)) {
    const resend = ['new','full','onboarding'].includes(action) && fd.get('resend') === 'on';
    return { ok: true, action: action as Reset, confirm, options: { resend } };
  }
  if (action !== 'seed') return { ok: false, error: 'Choose a testing action.' };
  const section = field('section');
  const start = field('start');
  const end = field('end');
  const integer = (key: string) => /^\d{1,3}$/.test(field(key)) ? Number(field(key)) : -1;
  const count = integer('count');
  const math = integer('math');
  const rw = integer('rw');
  if (!['both', 'math', 'rw'].includes(section) || count < 1 || count > 500 ||
      math < 0 || math > 100 || rw < 0 || rw > 100) {
    return { ok: false, error: 'Choose a section, 1–500 questions and whole percentages from 0 to 100.' };
  }
  if (!validDate(start) || !validDate(end) || end > today || start > end ||
      start < daysBefore(today, 730) || start < daysBefore(end, 364)) {
    return { ok: false, error: 'Choose up to 365 days within the last two years, ending today or earlier.' };
  }
  return { ok: true, action, confirm, options: { section, count, math, rw, start, end, exam: fd.get('exam') === 'on' } };
}

export function summarizeTestResult(action: Operation, data: Record<string, number | string>) {
  switch (action) {
    case 'mode': return 'Experience saved. Refresh the student window to see the change.';
    case 'new': return 'Full reset complete. Sign in as the student in a private window to test onboarding.';
    case 'full': return 'Full reset complete. Automatic onboarding requires self-study or no assigned tutor.';
    case 'onboarding': return 'Intake cleared. Open /welcome as the student to replay onboarding.';
    case 'plan': return `Removed ${data.plans} study plans and their tasks.`;
    case 'assignments': return `Removed ${data.assignments} assignment links for this student.`;
    case 'practice':
    case 'unseed': return `Removed ${data.answers} answers and ${data.sessions} sessions.`;
    case 'seed': return `Generated ${data.answers} answers (${data.correct} correct) across ${data.sessions} sessions. Replaced ${data.replaced} generated answers.`;
  }
}
