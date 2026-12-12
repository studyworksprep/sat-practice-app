// Practice-test results page (tutor tree). Mirror of the
// (student)-tree results page — same loader, same client island,
// different layout / nav (the AppNav wrapping this page is the
// (tutor) AppNav, not the (student) one). Used when a teacher /
// manager / admin reviews one of their students' completed tests.
// Serves both SAT (practice_test_attempts_v2) and ACT
// (act_practice_test_attempts) ids: the SAT loader runs first and
// the ACT loader is the fallback.
//
// Auth: requireRole gates this to tutor roles. RLS on
// practice_test_attempts_v2 (can_view(user_id)) enforces that the
// caller is actually allowed to see the specific student's
// attempts — if not, the loader returns 'not-found' and this page
// calls notFound().
//
// When the attempt completed one of the student's practice-test
// assignments, the header carries the Reviewed checkbox for it
// (loadPracticeTestReview matches attempt to assignment).

import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { loadTestResults } from '@/lib/practice-test/load-test-results';
import { loadActTestResults } from '@/lib/practice-test/load-act-test-results';
import { loadActReportInsights } from '@/lib/practice-test/load-act-report-insights';
import { ActTestResults } from '@/lib/practice-test/ActTestResults';
import { TestResultsInteractive } from
  '@/app/(student)/practice/test/attempt/[attemptId]/results/TestResultsInteractive';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { loadPracticeTestReview } from '@/lib/tutor/assignment-review-state';

export const dynamic = 'force-dynamic';

export default async function TutorPracticeTestResultsPage({ params }) {
  const { studentId, attemptId } = await params;
  const { user, profile, supabase } = await requireRole([
    'teacher', 'manager', 'admin',
  ]);

  const result = await loadTestResults({
    supabase,
    attemptId,
    viewerUserId: user.id,
    viewerRole: profile.role,
  });

  if (!result.ok) {
    if (result.code === 'in-progress') {
      // A tutor opened a still-in-progress attempt — no useful tutor
      // view of an active runner. Send them back to the student.
      redirect(`/tutor/students/${studentId}`);
    }
    // Not a SAT attempt — try the ACT table. One URL shape covers
    // both so the student page's test list can link uniformly. The
    // studentId check keeps a URL from pairing one student's path
    // with another student's attempt.
    const act = await loadActTestResults({ supabase, attemptId });
    if (!act.ok && act.code === 'in-progress' && act.attempt.userId === studentId) {
      // Same treatment as a running SAT attempt: nothing to show yet.
      redirect(`/tutor/students/${studentId}`);
    }
    if (act.ok && act.attempt.userId === studentId) {
      const [review, insights, { data: student }] = await Promise.all([
        loadPracticeTestReview(supabase, {
          attemptId,
          studentId: act.attempt.userId,
          testType: 'act',
          testId: act.attempt.sourceTest,
          finishedAt: act.attempt.finishedAt,
        }, user.id),
        loadActReportInsights({ supabase, attempt: act.attempt, sectionRows: act.sectionRows }),
        supabase.from('profiles').select('first_name, last_name, email').eq('id', studentId).maybeSingle(),
      ]);
      const studentName = [student?.first_name, student?.last_name].filter(Boolean).join(' ')
        || student?.email || null;
      const reviewLinks = act.sectionRows
        .filter((r) => r.sessionId)
        .map((r) => ({
          label: `${r.label} review`,
          href: `/tutor/sessions/${r.sessionId}`,
        }));
      return (
        <ActTestResults
          attempt={act.attempt}
          sectionRows={act.sectionRows}
          reviewLinks={reviewLinks}
          insights={insights}
          viewerNote={studentName}
          backHref={`/tutor/students/${studentId}/tests`}
          backLabel="← Back to tests & scores"
          headerExtra={reviewControl(review, act.attempt.userId)}
        />
      );
    }
    notFound();
  }

  const { ownerUserId, practiceTestId, finishedAt, status } = result.props;
  const review = status === 'completed' && ownerUserId
    ? await loadPracticeTestReview(supabase, {
      attemptId,
      studentId: ownerUserId,
      testType: 'sat',
      testId: practiceTestId,
      finishedAt,
    }, user.id)
    : null;
  return <TestResultsInteractive {...result.props} headerExtra={reviewControl(review, ownerUserId)} />;
}

function reviewControl(review, studentId) {
  if (!review) return null;
  return (
    <ReviewedCheckbox
      assignmentId={review.assignmentId}
      studentId={studentId}
      reviewed={review.state.reviewed}
      title={review.state.title}
      checkedLabel={review.state.label}
    />
  );
}
