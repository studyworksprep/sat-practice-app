// The slideshow banner is the overview; the feature guide below it lists
// every feature with the research behind it, then pricing. Guide content lives in
// lib/marketing/feature-research.ts. Metadata is in layout.tsx.

import FeatureGuide from '@/components/marketing/FeatureGuide';
import { managerGuide } from '@/lib/marketing/feature-research';
import TutorManagersDeck, { TutorManagersPricing } from './TutorManagersDeck';

export default function Page() {
  return (
    <>
      <TutorManagersDeck />
      <FeatureGuide guide={managerGuide} />
      <TutorManagersPricing />
    </>
  );
}
