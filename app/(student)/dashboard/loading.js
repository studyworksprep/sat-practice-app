// Dashboard-segment loading.js. Overrides the route group's generic
// PageSkeleton with a dashboard-shaped skeleton (primary-action card,
// then the to-do / practice and score / results columns), so the wait
// for the page's first reads lands on a layout that matches the real
// dashboard, not a generic placeholder.

import { DashboardSkeleton } from '@/lib/ui/DashboardSkeleton';

export default function StudentDashboardLoading() {
  return <DashboardSkeleton />;
}
