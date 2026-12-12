'use client';

import FeatureSlideshow, {
  PricingSection,
  SlideHero,
  SlideScreenshot,
  SlideFeatures,
  SlideTieredPricing,
} from '@/components/FeatureSlideshow';
import { SlideResults } from '@/components/SlideResults';
import { icons } from '@/components/MarketingIcons';
import { FEATURE_GUIDE_ANCHOR } from '@/lib/marketing/feature-research';
import { satResults } from '@/lib/marketing/results';

// Slide deck for the "Tutor Manager" persona.
//
// The framing: managers are running a tutoring firm's training
// operation. New tutors come in knowing some content but not the
// firm's methodology or the specific SAT material they'll be
// teaching. Studyworks is the structured curriculum for that
// training — real practice questions, real tests, the same reports
// the tutors will eventually hand to students. Managers assign the
// content, review the hard questions with their trainees, and track
// each tutor's readiness by watching how they handle the material
// themselves before they walk into a session with a student.
//
// This is explicitly NOT a self-directed-development pitch. It's a
// managed training pipeline framing. Reviewed Apr 2026.
//
// Nov 2026: a results slide (SlideResults, figures from
// lib/marketing/results.ts) follows the hero. It shows what the
// method produced for Studyworks Prep's own students; the copy stays
// careful not to promise those numbers to another firm's students.
//
// Nov 2026 copy pass: plain, friendly language. Tutor training itself
// is SAT-only (training pages filter test_type = 'sat'), so the hero
// keeps "SAT"; ACT and Lessons appear as part of what tutors get for
// their students. The mastery slide is icon cards now: its old
// screenshot (teacher-student-detail-2a) showed accuracy, not mastery.
//
// Screenshot filenames in /public/screenshots that back this deck:
//   manager-team-roster.png     — team dashboard (all tutors + stats)
//   manager-tutor-activity.png  — one tutor's training profile
//   score-report-introview.png  — reused; the score report tutors share
//   teacher-dashboard-1.png     — reused; what tutors see per student
//   teacher-student-detail-2a.png — reused; weighted mastery view
//
// The three manager-only screenshots can be captured from the demo
// routes under /features/tutor-managers/demo/{team-roster,tutor-activity,
// cohort-reports} — the demo pages render the live templates with
// hypothetical data for a 15-tutor / 100-student firm so the
// screenshots don't leak real student names.

const slides = [
  {
    content: ({ next }) => (
      <SlideHero
        title={<>Train Your Tutors on the<br/>Real SAT Content They&rsquo;ll Teach</>}
        subtitle="Studyworks gives you a simple, structured way to train new tutors. Assign the real practice questions and tests they'll teach from, go over the hard ones together, and see when each tutor is ready for their first student. Use the arrows to explore."
        ctaText="See the Manager Tools"
        onCtaClick="next"
        next={next}
        image="/screenshots/manager-team-roster.png"
        imageAlt="The manager view: every tutor on your team in one place"
      />
    ),
  },
  {
    content: (
      <SlideResults
        title="The Method Behind the Training"
        subtitle={`Studyworks Prep tutors work with their own students using the questions, reports, and mastery views your tutors will train on. Here's how ${satResults.students} of those students' SAT scores changed.`}
        points={[
          <>Gains came in both sections: a typical <strong>+{satResults.medianMathGain}</strong> in Math and <strong>+{satResults.medianReadingWritingGain}</strong> in Reading &amp; Writing.</>,
          'Training your team on the same tools means every tutor reads a score report and picks what to work on next the same way.',
        ]}
      />
    ),
  },
  {
    content: (
      <SlideScreenshot
        src="/screenshots/manager-tutor-activity.png"
        alt="Individual tutor training profile"
        title="Coach Each Tutor Where It Counts"
        description="Open any tutor's training profile to see their full practice record: how they're doing in each area and at each difficulty level, their recent practice, and every test they've taken. Find the topic they're weakest on, assign practice that will stretch them, and come to your next one-on-one ready to go over the hard questions together."
      />
    ),
  },
  {
    content: (
      <SlideScreenshot
        src="/screenshots/score-report-introview.png"
        alt="Score report: section scores, results by area, and top opportunities"
        title="The Same Reports Your Tutors Will Share With Students"
        description="These are the reports your tutors will use in every session: section scores, results for each area, and a ranked list of what to work on next. When new tutors train on these reports with real questions and real scores, they finish onboarding already comfortable with the tools they'll use every day."
      />
    ),
  },
  {
    content: (
      <SlideScreenshot
        src="/screenshots/teacher-dashboard-1.png"
        alt="Tutor dashboard: what tutors see for their students"
        title="What Your Tutors Will See Every Day"
        description="Once tutors finish training, this is where they'll manage their students, on the same dashboard they used during onboarding. You can open any tutor's view to see exactly what they see, help a new hire make sense of their first roster, or walk a struggling tutor through their own data."
      />
    ),
  },
  {
    content: (
      <SlideFeatures
        label="Mastery"
        title="One Measure of Progress for Your Whole Team"
        subtitle="Mastery tells your tutors whether a student really knows a skill, not just how many questions they got right. When every tutor reads it the same way, your methods carry over from one tutor to the next."
        features={[
          { icon: icons.weight, title: 'Harder questions count more', desc: 'A right answer on a hard question counts for more than one on an easy question.' },
          { icon: icons.stack, title: 'Enough practice to be sure', desc: 'A skill isn’t marked mastered until there are enough answers to show it.' },
          { icon: icons.clock, title: 'Recent work counts', desc: 'Strong recent practice gives a skill a small boost.' },
          { icon: icons.trendDown, title: 'Slipping skills get flagged', desc: 'When a nearly mastered skill starts to slide, your tutors see it right away.' },
        ]}
      />
    ),
  },
];

export default function TutorManagersDeck() {
  return (
    <FeatureSlideshow
      slides={slides}
      guideHref={`#${FEATURE_GUIDE_ANCHOR}`}
      pricingHref="#pricing"
    />
  );
}

// Pricing renders below the feature guide (see page.tsx), not as a slide.
export function TutorManagersPricing() {
  return (
    <PricingSection>
      <SlideTieredPricing
        title="Team Pricing That Scales With You"
        subtitle="Per-tutor pricing that drops as your team grows. Every tier unlocks the full manager toolkit and the full educator toolkit for every tutor on your staff."
        tiers={[
          {
            name: 'Solo',
            range: '1 tutor',
            price: '$39.99',
            period: 'per tutor / month for accounts created Nov. 8, 2026 or later; earlier accounts keep $29.99',
          },
          {
            name: 'Team',
            range: '2–10 tutors',
            price: '$24.99',
            period: 'per tutor / month',
            savings: 'Save 38%',
            highlight: true,
          },
          {
            name: 'Firm',
            range: '11+ tutors',
            price: '$19.99',
            period: 'per tutor / month',
            savings: 'Save 50%',
          },
        ]}
        items={[
          'Full educator toolkit for every tutor',
          'Manager dashboard & team training roster',
          'Assign practice questions and tests to tutors',
          'Per-tutor mastery and practice test tracking',
          'Student–tutor assignment and reassignment',
          'Team-wide reporting and exportable CSVs',
          'Access to any tutor’s student view',
          'Every student tool, including ACT practice and lessons',
        ]}
        note={{
          title: 'Running a larger organization?',
          text: <>Tutoring firms with 30+ tutors, school districts, and partners of <a href="https://www.studyworksprep.com" target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: 'var(--color-teal-700)' }}>Studyworks Prep</a> get custom pricing and onboarding. Reach out to set up an org account.</>,
          bg: 'color-mix(in srgb, var(--color-teal-600) 6%, transparent)',
          border: 'color-mix(in srgb, var(--color-teal-600) 25%, transparent)',
          titleColor: 'var(--color-teal-700)',
          textColor: 'var(--color-teal-700)',
        }}
      />
    </PricingSection>
  );
}
