// The slideshow is the overview; the feature guide below it lists
// every feature with the research behind it. Guide content lives in
// lib/marketing/feature-research.ts. Metadata is in layout.tsx.

import FeatureGuide from '@/components/marketing/FeatureGuide';
import { studentGuide } from '@/lib/marketing/feature-research';
import StudentsDeck from './StudentsDeck';

export default function Page() {
  return (
    <>
      <StudentsDeck />
      <FeatureGuide guide={studentGuide} />
    </>
  );
}
