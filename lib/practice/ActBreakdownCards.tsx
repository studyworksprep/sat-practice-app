import { ACT_SECTIONS, sectionLabel } from './act-taxonomy';
import { SkillBreakdownCard } from './SkillBreakdownCard';
import type { ActReportCategory, ActReportMetric } from '../practice-test/act-report';

type CategoryMetric = { name: string; correct: number; total: number };
type SectionMetric = CategoryMetric & {
  code: string;
  skills?: CategoryMetric[];
  categories?: ActReportCategory[];
  /** ACT's Modeling category: its questions also count in the
   *  categories above, so it is drawn as its own row and left out of
   *  the section percentage. */
  modeling?: ActReportMetric | null;
};

export function ActBreakdownCards({ domains }: { domains: SectionMetric[] }) {
  return ACT_SECTIONS.map((section) => {
    const domain = domains.find((entry) => entry.code === section);
    if (!domain) return null;
    const categories = domain.categories?.length ? domain.categories : domain.skills?.length ? domain.skills : [domain];
    const rows = categories.map((category) => ({ ...category, skills: [category] }));
    const modeling = domain.modeling && domain.modeling.total > 0 ? domain.modeling : null;
    return (
      <SkillBreakdownCard
        key={section}
        title={sectionLabel(section)}
        showPriorityLegend={false}
        tone={section === 'math' ? 'math' : 'rw'}
        domains={modeling
          ? [...rows, {
            ...modeling,
            skills: [modeling],
            note: 'These questions also count in the categories above.',
            excludeFromTotal: true,
          }]
          : rows}
      />
    );
  });
}
