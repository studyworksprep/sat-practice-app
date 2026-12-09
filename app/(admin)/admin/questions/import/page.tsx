import { requireRole } from '@/lib/api/auth';
import { listImportSets } from './set-actions';
import { ImportComparison } from './ImportComparison';
import s from './import.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';
// Fetching up to 100 questions from College Board plus duplicate checks can
// exceed the default Server Action budget; applies to this page's actions.
export const maxDuration = 60;

export default async function ImportPage() {
  await requireRole(['admin']);
  return <main className={s.main}>
    <BackLink href="/admin/questions">Question bank</BackLink>
    <header className={s.heading}><div><p className={s.eyebrow}>Admin · Question import</p><h1>Import questions</h1><p>Compare renderings, review each question, and bring the selected questions into the right practice bank.</p></div><span className={s.badge}>Admin workspace</span></header>
    <ImportComparison initialSets={await listImportSets()} showLocalPilot={process.env.NODE_ENV !== 'production'} />
  </main>;
}
