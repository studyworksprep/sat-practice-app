// Feature guides for the public persona pages (/features/students,
// /features/teachers, /features/tutor-managers). Each page keeps its
// slideshow as the overview; the guide below it lists every feature
// with what it does and the research behind its design.
//
// Rules for this file (Dec 2026, from the owner's brief):
//   * Describe only features that exist in the product today. Each
//     entry was checked against the code and the status ledger in
//     docs/upgrade-plan-2026-07.md on 2026-12-10 (review queue:
//     lib/review/schedule.ts + queue.ts; mastery: lib/mastery.ts;
//     hints and step-back: §3.2; plans: lib/plan; tutor and manager
//     surfaces: §2.4, §4.2–4.4, §5.2). If a feature is removed or
//     changed, change its entry here in the same PR.
//   * No score-gain claims and no pricing. The studies are about how
//     people learn in general, not about Studyworks; the copy says
//     why a feature is designed the way it is, never how many points
//     it will add.
//   * Every source below was opened and its DOI checked while
//     writing. Findings the study-skills series treats as contested
//     (Dunning-Kruger, growth-mindset interventions, "10,000 hours",
//     learning styles) are not used.
//   * Features that are conveniences rather than teaching choices
//     (Bluebook upload, extended time, invites) go in `extras`, with
//     no research attached, rather than borrowing a citation that
//     doesn't fit.

export type SourceId =
  | 'adesope2017'
  | 'atkinson2000'
  | 'bjork2013'
  | 'blackWiliam1998'
  | 'brunmair2019'
  | 'cepeda2006'
  | 'cepeda2008'
  | 'chandler1992'
  | 'dunlosky2013'
  | 'dunloskyRawson2012'
  | 'gollwitzer2006'
  | 'hattie2007'
  | 'hill2005'
  | 'kraft2018'
  | 'kulik1990'
  | 'metcalfe2017'
  | 'metcalfeKornell2005'
  | 'murre2015'
  | 'pashler2005'
  | 'roediger2006'
  | 'rohrer2007'
  | 'szpunar2013'
  | 'wood1976';

export interface Source {
  /** Short in-text form, e.g. "Cepeda et al., 2006". */
  short: string;
  /** Full reference, APA-style. */
  full: string;
  url: string;
}

const doi = (d: string) => `https://doi.org/${d}`;

export const sources: Record<SourceId, Source> = {
  adesope2017: {
    short: 'Adesope et al., 2017',
    full: 'Adesope, O. O., Trevisan, D. A., & Sundararajan, N. (2017). Rethinking the use of tests: A meta-analysis of practice testing. Review of Educational Research, 87(3), 659–701.',
    url: doi('10.3102/0034654316689306'),
  },
  atkinson2000: {
    short: 'Atkinson et al., 2000',
    full: 'Atkinson, R. K., Derry, S. J., Renkl, A., & Wortham, D. (2000). Learning from examples: Instructional principles from the worked examples research. Review of Educational Research, 70(2), 181–214.',
    url: doi('10.3102/00346543070002181'),
  },
  bjork2013: {
    short: 'Bjork et al., 2013',
    full: 'Bjork, R. A., Dunlosky, J., & Kornell, N. (2013). Self-regulated learning: Beliefs, techniques, and illusions. Annual Review of Psychology, 64, 417–444.',
    url: doi('10.1146/annurev-psych-113011-143823'),
  },
  blackWiliam1998: {
    short: 'Black & Wiliam, 1998',
    full: 'Black, P., & Wiliam, D. (1998). Assessment and classroom learning. Assessment in Education: Principles, Policy & Practice, 5(1), 7–74.',
    url: doi('10.1080/0969595980050102'),
  },
  brunmair2019: {
    short: 'Brunmair & Richter, 2019',
    full: 'Brunmair, M., & Richter, T. (2019). Similarity matters: A meta-analysis of interleaved learning and its moderators. Psychological Bulletin, 145(11), 1029–1052.',
    url: doi('10.1037/bul0000209'),
  },
  cepeda2006: {
    short: 'Cepeda et al., 2006',
    full: 'Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., & Rohrer, D. (2006). Distributed practice in verbal recall tasks: A review and quantitative synthesis. Psychological Bulletin, 132(3), 354–380.',
    url: doi('10.1037/0033-2909.132.3.354'),
  },
  cepeda2008: {
    short: 'Cepeda et al., 2008',
    full: 'Cepeda, N. J., Vul, E., Rohrer, D., Wixted, J. T., & Pashler, H. (2008). Spacing effects in learning: A temporal ridgeline of optimal retention. Psychological Science, 19(11), 1095–1102.',
    url: doi('10.1111/j.1467-9280.2008.02209.x'),
  },
  chandler1992: {
    short: 'Chandler & Sweller, 1992',
    full: 'Chandler, P., & Sweller, J. (1992). The split-attention effect as a factor in the design of instruction. British Journal of Educational Psychology, 62(2), 233–246.',
    url: doi('10.1111/j.2044-8279.1992.tb01017.x'),
  },
  dunlosky2013: {
    short: 'Dunlosky et al., 2013',
    full: 'Dunlosky, J., Rawson, K. A., Marsh, E. J., Nathan, M. J., & Willingham, D. T. (2013). Improving students’ learning with effective learning techniques. Psychological Science in the Public Interest, 14(1), 4–58.',
    url: doi('10.1177/1529100612453266'),
  },
  dunloskyRawson2012: {
    short: 'Dunlosky & Rawson, 2012',
    full: 'Dunlosky, J., & Rawson, K. A. (2012). Overconfidence produces underachievement: Inaccurate self evaluations undermine students’ learning and retention. Learning and Instruction, 22(4), 271–280.',
    url: doi('10.1016/j.learninstruc.2011.08.003'),
  },
  gollwitzer2006: {
    short: 'Gollwitzer & Sheeran, 2006',
    full: 'Gollwitzer, P. M., & Sheeran, P. (2006). Implementation intentions and goal achievement: A meta-analysis of effects and processes. Advances in Experimental Social Psychology, 38, 69–119.',
    url: doi('10.1016/S0065-2601(06)38002-1'),
  },
  hattie2007: {
    short: 'Hattie & Timperley, 2007',
    full: 'Hattie, J., & Timperley, H. (2007). The power of feedback. Review of Educational Research, 77(1), 81–112.',
    url: doi('10.3102/003465430298487'),
  },
  hill2005: {
    short: 'Hill et al., 2005',
    full: 'Hill, H. C., Rowan, B., & Ball, D. L. (2005). Effects of teachers’ mathematical knowledge for teaching on student achievement. American Educational Research Journal, 42(2), 371–406.',
    url: doi('10.3102/00028312042002371'),
  },
  kraft2018: {
    short: 'Kraft et al., 2018',
    full: 'Kraft, M. A., Blazar, D., & Hogan, D. (2018). The effect of teacher coaching on instruction and achievement: A meta-analysis of the causal evidence. Review of Educational Research, 88(4), 547–588.',
    url: doi('10.3102/0034654318759268'),
  },
  kulik1990: {
    short: 'Kulik et al., 1990',
    full: 'Kulik, C.-L. C., Kulik, J. A., & Bangert-Drowns, R. L. (1990). Effectiveness of mastery learning programs: A meta-analysis. Review of Educational Research, 60(2), 265–299.',
    url: doi('10.3102/00346543060002265'),
  },
  metcalfe2017: {
    short: 'Metcalfe, 2017',
    full: 'Metcalfe, J. (2017). Learning from errors. Annual Review of Psychology, 68, 465–489.',
    url: doi('10.1146/annurev-psych-010416-044022'),
  },
  metcalfeKornell2005: {
    short: 'Metcalfe & Kornell, 2005',
    full: 'Metcalfe, J., & Kornell, N. (2005). A region of proximal learning model of study time allocation. Journal of Memory and Language, 52(4), 463–477.',
    url: doi('10.1016/j.jml.2004.12.001'),
  },
  murre2015: {
    short: 'Murre & Dros, 2015',
    full: 'Murre, J. M. J., & Dros, J. (2015). Replication and analysis of Ebbinghaus’ forgetting curve. PLOS ONE, 10(7), e0120644.',
    url: doi('10.1371/journal.pone.0120644'),
  },
  pashler2005: {
    short: 'Pashler et al., 2005',
    full: 'Pashler, H., Cepeda, N. J., Wixted, J. T., & Rohrer, D. (2005). When does feedback facilitate learning of words? Journal of Experimental Psychology: Learning, Memory, and Cognition, 31(1), 3–8.',
    url: doi('10.1037/0278-7393.31.1.3'),
  },
  roediger2006: {
    short: 'Roediger & Karpicke, 2006',
    full: 'Roediger, H. L., III, & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. Psychological Science, 17(3), 249–255.',
    url: doi('10.1111/j.1467-9280.2006.01693.x'),
  },
  rohrer2007: {
    short: 'Rohrer & Taylor, 2007',
    full: 'Rohrer, D., & Taylor, K. (2007). The shuffling of mathematics problems improves learning. Instructional Science, 35(6), 481–498.',
    url: doi('10.1007/s11251-007-9015-8'),
  },
  szpunar2013: {
    short: 'Szpunar et al., 2013',
    full: 'Szpunar, K. K., Khan, N. Y., & Schacter, D. L. (2013). Interpolated memory tests reduce mind wandering and improve learning of online lectures. Proceedings of the National Academy of Sciences, 110(16), 6313–6317.',
    url: doi('10.1073/pnas.1221764110'),
  },
  wood1976: {
    short: 'Wood et al., 1976',
    full: 'Wood, D., Bruner, J. S., & Ross, G. (1976). The role of tutoring in problem solving. Journal of Child Psychology and Psychiatry, 17(2), 89–100.',
    url: doi('10.1111/j.1469-7610.1976.tb00381.x'),
  },
};

export interface GuideFeature {
  title: string;
  /** What the feature does, in plain words. */
  what: string;
  /** Why it is built this way: the research, in plain words. */
  why: string;
  sources: SourceId[];
}

export interface GuideGroup {
  label: string;
  features: GuideFeature[];
}

export interface GuideExtra {
  title: string;
  desc: string;
}

export interface FeatureGuideContent {
  /** Anchor id the slideshow links to. */
  id: string;
  title: string;
  intro: string;
  groups: GuideGroup[];
  extrasTitle: string;
  extras: GuideExtra[];
}

export const FEATURE_GUIDE_ANCHOR = 'every-feature';

const RESEARCH_NOTE =
  'Each feature below says what it does and why it’s built that way. The studies are about how people learn in general, not about Studyworks, so they explain the design. They are not a promise of any particular score.';

// ─── Students ─────────────────────────────────────────────────────

export const studentGuide: FeatureGuideContent = {
  id: FEATURE_GUIDE_ANCHOR,
  title: 'Every feature, and the research behind it',
  intro: RESEARCH_NOTE,
  groups: [
    {
      label: 'Practice',
      features: [
        {
          title: 'SAT and ACT question banks',
          what: 'Thousands of SAT questions and more than 1,800 ACT questions. Pick the section, skill, and difficulty you want to work on.',
          why: 'Answering questions is one of the best ways to study, not just a way to check what you know. Pulling an answer from memory makes it easier to remember later than reading it again. A major review of ten common study methods rated practice testing as one of only two with high usefulness.',
          sources: ['roediger2006', 'dunlosky2013'],
        },
        {
          title: 'A worked solution for every SAT question',
          what: 'After you answer, you can see a step-by-step explanation of the right answer.',
          why: 'Feedback matters most when you get something wrong. In one study, feedback after a wrong answer made a large difference to what people remembered later, while feedback after a right answer changed little. Feedback also helps most when it shows how to do the task, not just whether you were right.',
          sources: ['pashler2005', 'hattie2007'],
        },
        {
          title: 'Hints, one at a time',
          what: 'Stuck? “Need a nudge?” shows one hint, then another if you need it. A right answer reached with a hint earns half credit toward mastery.',
          why: 'Good tutors give just enough help to get a student moving, then step back. Researchers call this scaffolding. Showing one hint at a time keeps you doing most of the thinking. Half credit keeps your mastery score honest about what you can do on your own.',
          sources: ['wood1976'],
        },
        {
          title: 'A step back when you’re stuck',
          what: 'If you miss two questions in a row, you can try an easier question on the same skill or open the lesson for it. It’s on by default if you study on your own. If you work with a tutor it starts off, and you or your tutor can turn it on.',
          why: 'Study time pays off most on material that’s just beyond what you can already do, not far beyond it. Two misses in a row is a sign the question is out of reach for now. A slightly easier question brings it back into range.',
          sources: ['metcalfeKornell2005', 'wood1976'],
        },
        {
          title: 'Desmos beside the question',
          what: 'Math practice has the Desmos graphing calculator built in, next to the question rather than in another window.',
          why: 'Having to look back and forth between two separate sources of information makes learning harder. Putting them side by side cuts down that extra effort. It also means you practice with the same calculator you’ll use on test day.',
          sources: ['chandler1992'],
        },
      ],
    },
    {
      label: 'Lessons',
      features: [
        {
          title: 'Short lessons with questions built in',
          what: 'More than 40 short SAT lessons, each on one skill or strategy. Short explanations take turns with quick questions, and every answer gets feedback.',
          why: 'Stopping for a few questions during a lesson helps you stay focused and remember more. In one study, students watching a recorded lecture let their minds wander less and learned more when short quizzes were mixed in. Studying worked examples before solving problems on your own also helps when a skill is new.',
          sources: ['szpunar2013', 'atkinson2000'],
        },
        {
          title: 'A check two days after each lesson',
          what: 'Two days after you finish a lesson, a short check on it shows up in your review.',
          why: 'Rereading feels more useful right after you learn something. A short test does more for what you remember days later. In the classic study, students who tested themselves remembered more after two days and after a week than students who reread.',
          sources: ['roediger2006', 'cepeda2006'],
        },
        {
          title: '“Learn it first” suggestions',
          what: 'When you keep missing a skill that has a lesson, the Review area and your practice reports suggest that lesson before more practice.',
          why: 'When a skill is new, seeing it worked out step by step helps more than struggling through problems alone. Once you understand the idea, practice questions help it stick.',
          sources: ['atkinson2000'],
        },
      ],
    },
    {
      label: 'Review',
      features: [
        {
          title: 'Spaced review',
          what: 'A question you miss comes back for review after about a day. Each time you get it right, the next review is pushed further out, up to about a month. Your Review area shows what’s due.',
          why: 'Spreading reviews out over time leads to better memory than doing them all at once. This is one of the most reliable findings about learning. The best gap between reviews also depends on how long you need to remember something. That’s why reviews stop spreading out at about a month, a scale that fits a test date.',
          sources: ['cepeda2006', 'cepeda2008'],
        },
        {
          title: 'Slipping skills get flagged',
          what: 'If a skill you’d nearly mastered starts to slide, it’s flagged and a short drill on it is added to your review.',
          why: 'We forget fastest soon after learning, and keep forgetting more slowly after that. Catching a skill as it slips is quicker than learning it again from scratch.',
          sources: ['murre2015'],
        },
        {
          title: 'Weak questions drill',
          what: 'Brings back the questions that gave you the most trouble, starting with recent misses and harder questions.',
          why: 'A mistake that’s corrected and then tried again can become something you know well. Research on learning from errors finds that a wrong answer followed by the right one is often remembered well, especially if you take the correction seriously.',
          sources: ['metcalfe2017', 'pashler2005'],
        },
        {
          title: 'Error Log',
          what: 'Write down why you missed a question and how you’ll avoid it next time.',
          why: 'Errors help learning when you engage with what went wrong instead of moving past it. Writing down the reason forces that step. It also builds a list of the traps that catch you most often.',
          sources: ['metcalfe2017'],
        },
        {
          title: 'Flashcards',
          what: 'Save any idea, term, or formula. Rate how well you knew each card; the ones you struggled with come back sooner.',
          why: 'Flashcards work because they make you pull the answer from memory. Scheduling the cards you find hard to come back sooner, and the easy ones later, combines that with spaced review.',
          sources: ['dunlosky2013', 'cepeda2006'],
        },
      ],
    },
    {
      label: 'Tests and reports',
      features: [
        {
          title: 'Full-length SAT and ACT practice tests',
          what: 'Timed Digital SAT tests that adapt the way the real test does, and timed ACT tests in the classic or 2025 format.',
          why: 'Taking practice tests helps you learn, not just measure. A review of many studies found that practice testing beat restudying across school levels and many kinds of tests. A full-length test also shows how you do under real time limits.',
          sources: ['adesope2017', 'roediger2006'],
        },
        {
          title: 'Score reports that break down your score',
          what: 'Your score for each section, then how you did in each skill and at each difficulty level, and how long you spent on each question.',
          why: 'Students often feel more ready than they are, and people who think they know something stop studying it too soon. A breakdown by skill gives you something firmer than a feeling to go on. The timing data shows whether a miss came from the content or from pacing.',
          sources: ['dunloskyRawson2012', 'bjork2013'],
        },
        {
          title: 'The Opportunity Index',
          what: 'Ranks the skills you missed by how many points they could add, so you know what to study first.',
          why: 'Study time pays off most on skills you’ve nearly got, not on the ones you’ve mastered or the ones furthest out of reach. The Opportunity Index uses your results to point you to those first.',
          sources: ['metcalfeKornell2005'],
        },
      ],
    },
    {
      label: 'Plan and progress',
      features: [
        {
          title: 'A weekly study plan',
          what: 'Tell us your goal and test date, and your plan lays out lessons, practice, review, and mixed practice week by week. It adjusts if you fall behind or get ahead.',
          why: 'People follow through more often when they decide in advance what they’ll do and when. The plan also builds in spaced review, and mixes different kinds of questions together. Mixed practice helps you learn to tell which method a problem needs, especially when problems look alike, as they often do in math.',
          sources: ['gollwitzer2006', 'rohrer2007', 'brunmair2019'],
        },
        {
          title: 'Mastery for every skill',
          what: 'A score for each skill that counts harder questions more, needs enough answers before a skill counts as mastered, and gives half credit for answers reached with a hint.',
          why: 'Mastery learning means moving on once a skill is solid, not once time runs out, and programs built that way have a strong track record. Requiring enough answers keeps a lucky streak from counting as mastery. That matters because students tend to overrate what they know.',
          sources: ['kulik1990', 'dunloskyRawson2012'],
        },
      ],
    },
  ],
  extrasTitle: 'Also included',
  extras: [
    { title: 'Extended time', desc: 'Set your extra time once and every timed SAT or ACT practice test uses it.' },
    { title: 'Bluebook results upload', desc: 'Bring in your College Board practice test results for the same detailed report.' },
    { title: 'Mark for review', desc: 'Flag any question to come back to later.' },
    { title: 'Practice history', desc: 'Every session and test is saved and charted over time.' },
    { title: 'Common SAT Words', desc: '10 vocabulary sets, ready to study.' },
  ],
};

// ─── Teachers and tutors ──────────────────────────────────────────

export const teacherGuide: FeatureGuideContent = {
  id: FEATURE_GUIDE_ANCHOR,
  title: 'Every tool, and the research behind it',
  intro: RESEARCH_NOTE,
  groups: [
    {
      label: 'See where each student stands',
      features: [
        {
          title: 'Your roster and dashboard',
          what: 'Every student in one place: who’s practicing, how they’re doing, and who needs your attention. Your dashboard also shows the hardest and easiest questions across your roster.',
          why: 'Teaching improves when teachers keep checking what students have learned and change what they do next to match. A landmark review of this kind of everyday assessment found it one of the most effective ways to raise achievement.',
          sources: ['blackWiliam1998'],
        },
        {
          title: 'A full profile for every student',
          what: 'Each student’s page has tabs for an overview, assignments, tests and scores, practice, skill coverage, statistics, and their study plan.',
          why: 'Students tend to overrate what they know, so what they tell you at the start of a session isn’t always the full story. Their actual record gives you firmer ground to plan from.',
          sources: ['dunloskyRawson2012', 'blackWiliam1998'],
        },
        {
          title: 'Skill coverage',
          what: 'For each area of the test: which skills a student has started, mastered, or let slip, and how many reviews are due.',
          why: 'Skills fade fastest soon after they’re learned. Seeing which ones are slipping tells you what to revisit before it’s gone, rather than after a practice test shows it.',
          sources: ['murre2015', 'cepeda2006'],
        },
        {
          title: 'Performance across your roster',
          what: 'Heat maps of how your students are doing in each skill, with the change in mastery over the last four weeks. Sort to find the skills improving least.',
          why: 'If a whole group is stuck on the same skill, the fix is usually in the teaching, not the students. Feedback like this is what makes everyday assessment useful: it changes what the teacher does next.',
          sources: ['blackWiliam1998'],
        },
      ],
    },
    {
      label: 'Assign the right work',
      features: [
        {
          title: 'Assign from a student’s weaknesses',
          what: 'Start an assignment from a student’s profile and it opens already set to the skills they’ve missed most.',
          why: 'Practice time pays off most on skills a student has nearly got. Starting from their actual misses puts the homework there by default.',
          sources: ['metcalfeKornell2005', 'blackWiliam1998'],
        },
        {
          title: 'Question sets, lessons, and full-length tests',
          what: 'Assign SAT or ACT question sets by skill and difficulty, any of 40+ lessons, or full-length practice tests. Save a set as a template, or send a fresh copy to another student.',
          why: 'Answering questions builds memory better than rereading, and practice tests help students learn as well as show what they know. Assigned practice turns that into a routine between sessions.',
          sources: ['roediger2006', 'adesope2017'],
        },
        {
          title: 'Review finished work together',
          what: 'Finished assignments wait in a “Not yet reviewed” list until you mark that you’ve gone over them with the student.',
          why: 'Feedback is one of the strongest influences on learning, but only when it reaches the student and shows them how to improve. Keeping finished work in front of you until it’s been discussed makes sure that happens.',
          sources: ['hattie2007'],
        },
      ],
    },
    {
      label: 'Teach in the session',
      features: [
        {
          title: 'Presenter mode',
          what: 'Go through an assignment or practice test full screen: reveal answers one at a time, draw on the question, and work with Desmos alongside math questions.',
          why: 'Walking through a worked example helps students when a skill is still new. Keeping the question, your notes, and the calculator on one screen means students don’t have to look back and forth between them.',
          sources: ['atkinson2000', 'chandler1992'],
        },
        {
          title: 'Score reports and the Opportunity Index',
          what: 'The same reports your students see: section scores, results by skill and difficulty, a ranked list of what to work on next, and timing for every question.',
          why: 'Going over the same numbers together helps students see where they really are, instead of relying on how ready they feel. The timing data tells you whether a miss came from the content or from pacing.',
          sources: ['dunloskyRawson2012', 'metcalfeKornell2005'],
        },
      ],
    },
    {
      label: 'Plan the weeks ahead',
      features: [
        {
          title: 'Study plans you can edit',
          what: 'Generate a week-by-week plan from a student’s goal and test date, then move, swap, add, or remove tasks. See whether each student is on track, behind, or ahead, and review suggested updates each week before they go out.',
          why: 'A plan that says what to do and when makes follow-through more likely. The plans space review over the weeks before the test and mix question types, both well-supported ways to make learning last.',
          sources: ['gollwitzer2006', 'cepeda2008', 'rohrer2007'],
        },
        {
          title: 'You decide how much help students get',
          what: 'Students get hints one at a time, and hinted answers count for half in mastery. For each student, choose whether they’re offered an easier question after two misses in a row.',
          why: 'Good scaffolding gives just enough help and fades as the student gets better. Half credit for hinted answers keeps the mastery score honest about what a student can do alone. And a student working through an assignment you built may be better off without detours, so the choice is yours.',
          sources: ['wood1976'],
        },
      ],
    },
    {
      label: 'Make it stick',
      features: [
        {
          title: 'Mastery for every skill',
          what: 'Counts harder questions more, needs enough answers before a skill counts as mastered, and flags skills that start to slide.',
          why: 'Mastery learning means moving on once a skill is solid, and programs built that way have a strong track record. Requiring enough evidence keeps a lucky streak from passing as mastery.',
          sources: ['kulik1990'],
        },
        {
          title: 'Spaced review between sessions',
          what: 'Missed questions come back for each student on a schedule, from about a day later out to about a month, with a check two days after every lesson.',
          why: 'Spreading review out over time is one of the most reliable ways to make learning last. Your students get it automatically, so session time can go to new material.',
          sources: ['cepeda2006', 'roediger2006'],
        },
        {
          title: 'Error Log and review drills',
          what: 'Students note why they missed each question and how they’ll avoid it, and you see every entry. Send any student to a drill of the questions they’ve missed most.',
          why: 'Mistakes help learning when students work out what went wrong and try again. The Error Log also shows you the student’s own thinking, which a score alone can’t.',
          sources: ['metcalfe2017'],
        },
      ],
    },
  ],
  extrasTitle: 'Also included',
  extras: [
    { title: 'Invite students by email', desc: 'Each student gets a personal code to join your roster.' },
    { title: 'ACT for every tool', desc: 'Assignments, tests, and reports work for ACT students too.' },
    { title: 'Bluebook upload and official scores', desc: 'Bring in College Board results and record real SAT and PSAT scores.' },
    { title: 'Concept and wrong-answer tags', desc: 'Find questions by concept and label the trap behind each wrong answer.' },
    { title: 'Question notes', desc: 'Keep your own notes on any question in the bank.' },
    { title: 'Desmos solutions', desc: 'One-click graphing solutions for most SAT math questions.' },
  ],
};

// ─── Tutor managers ───────────────────────────────────────────────

export const managerGuide: FeatureGuideContent = {
  id: FEATURE_GUIDE_ANCHOR,
  title: 'Every manager tool, and the research behind it',
  intro: RESEARCH_NOTE,
  groups: [
    {
      label: 'Train your tutors',
      features: [
        {
          title: 'Training on the real material',
          what: 'Assign practice questions and full-length SAT tests to any tutor. Each tutor practices in a training profile kept separate from student data.',
          why: 'What a tutor knows about the content, and about how students get it wrong, matters. A large study of elementary math teachers found that their knowledge of math for teaching predicted how much their students gained. Training tutors on the same questions their students will see builds that knowledge.',
          sources: ['hill2005', 'roediger2006'],
        },
        {
          title: 'A training profile for every tutor',
          what: 'Each tutor’s mastery by SAT area and skill, their practice test scores over time, their recent practice, and a ranked list of what they should work on next.',
          why: 'Tutors, like students, can feel more ready than they are. A record of how they actually handle the material tells you when someone is ready for their first student, and what to cover with them first.',
          sources: ['dunloskyRawson2012', 'hill2005'],
        },
        {
          title: 'Go over the hard questions together',
          what: 'Flag any question to review in a training session, and work through it with the same tools tutors use with students.',
          why: 'Coaching, meaning regular one-on-one work with a more experienced colleague, is one of the better-supported ways to improve teaching. A review of rigorous studies found it improved both teachers’ instruction and their students’ achievement.',
          sources: ['kraft2018'],
        },
      ],
    },
    {
      label: 'Support your team',
      features: [
        {
          title: 'Your team in one place',
          what: 'Every tutor’s training progress and accuracy in one list, plus reports on your team’s students in one place.',
          why: 'Using evidence of learning to decide what to do next works for managers as well as teachers. Seeing the whole team at once shows where coaching time will help most.',
          sources: ['blackWiliam1998'],
        },
        {
          title: 'Signals on how each tutor’s students are moving',
          what: 'For each tutor: how their students’ mastery has changed, how much assigned work gets finished, and how many students are on track with their plans. These are shown as signals to look into, not rankings.',
          why: 'Coaching works best when it’s aimed at something specific. These signals help you decide whom to check in with and what to look at, while leaving room for the context behind the numbers.',
          sources: ['kraft2018'],
        },
        {
          title: 'One way to measure progress',
          what: 'Every tutor uses the same mastery scores, score reports, and Opportunity Index, so a student’s progress reads the same no matter who they work with.',
          why: 'Mastery counts harder questions more and needs enough answers to be sure, which keeps lucky streaks from passing as progress. Using one measure across the team makes it easier to coach and to hand a student between tutors.',
          sources: ['kulik1990'],
        },
      ],
    },
  ],
  extrasTitle: 'Also included',
  extras: [
    { title: 'Match students with tutors', desc: 'Assign students to tutors once they’re ready, and reassign as needed.' },
    { title: 'See any tutor’s view', desc: 'Open exactly what a tutor sees when they plan a session.' },
    { title: 'The full tutor toolkit', desc: 'Every roster, assignment, plan, report, and presenter tool your tutors use.' },
    { title: 'Every student tool', desc: 'SAT and ACT practice and tests, 40+ lessons, spaced review, and the Error Log.' },
  ],
};

/** Sources cited by a guide, in first-cited order. */
export function citedSources(guide: FeatureGuideContent): { id: SourceId; source: Source }[] {
  const seen = new Set<SourceId>();
  const out: { id: SourceId; source: Source }[] = [];
  for (const g of guide.groups) {
    for (const f of g.features) {
      for (const id of f.sources) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push({ id, source: sources[id] });
        }
      }
    }
  }
  return out;
}
