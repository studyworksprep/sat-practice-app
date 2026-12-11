// The slideshow banner is the overview; the feature guide below it lists
// every feature with the research behind it, then pricing. Guide content lives in
// lib/marketing/feature-research.ts. Metadata is in layout.tsx.

import FeatureGuide from '@/components/marketing/FeatureGuide';
import { studentGuide } from '@/lib/marketing/feature-research';
import StudentsDeck, { StudentsPricing } from './StudentsDeck';

export default function Page() {
  return (
    <>
      <StudentsDeck />
      <FeatureGuide guide={studentGuide} />
      <StudentsPricing />
    </>
  );
}
