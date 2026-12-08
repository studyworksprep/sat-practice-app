// The student behind every tab of the tutor's student page.
//
// One profiles read per request: the shared header and the tab under it
// both ask for the student, and React.cache hands the second caller the
// first caller's row. The read rides the caller's RLS-scoped client, so
// a student the caller can't see comes back null and the page 404s.

import { cache } from 'react';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { parseTimeAccommodation } from '@/lib/practice/time-accommodation';
import type { TimeAccommodation } from '@/lib/practice/time-accommodation';

export const STAFF_ROLES = ['teacher', 'manager', 'admin'] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StudentProfile {
  id: string;
  name: string;
  email: string | null;
  highSchool: string | null;
  graduationYear: number | null;
  targetScore: number | null;
  /** The SAT date the student or tutor chose (profiles.sat_test_date). */
  satTestDate: string | null;
  /** The start date a tutor set; null when nobody set one. */
  startDate: string | null;
  /** startDate, else the signup timestamp. */
  effectiveStartDate: string | null;
  /** The step-back switch as stored; null = never set. */
  detourPreference: boolean | null;
  timeAccommodation: TimeAccommodation;
}

export const loadStudentProfile = cache(async (studentId: string): Promise<StudentProfile | null> => {
  // A malformed id can't match a row; skip the query (and its uuid
  // cast error) and let the caller 404.
  if (!UUID_RE.test(studentId)) return null;
  const { supabase } = await requireRole(STAFF_ROLES);
  const { data, error } = await supabase
    .from('profiles')
    .select(`
      id, first_name, last_name, email, high_school, graduation_year,
      target_sat_score, sat_test_date, start_date, created_at,
      practice_detours_enabled, time_accommodation
    `)
    .eq('id', studentId)
    .maybeSingle();
  if (error) throw new Error(`Failed to load student: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    name: [data.first_name, data.last_name].filter(Boolean).join(' ') || data.email || 'Unknown',
    email: data.email,
    highSchool: data.high_school,
    graduationYear: data.graduation_year,
    targetScore: data.target_sat_score,
    satTestDate: data.sat_test_date,
    startDate: data.start_date,
    effectiveStartDate: data.start_date ?? data.created_at ?? null,
    detourPreference: data.practice_detours_enabled,
    timeAccommodation: parseTimeAccommodation(data.time_accommodation),
  };
});

/** Auth + the student, for a tab's page. 404s when the caller can't see
 *  the student. Every tab calls this itself: the shared layout does not
 *  re-run when the tutor moves between tabs. */
export async function requireStudentPage(studentId: string) {
  const ctx = await requireRole(STAFF_ROLES);
  const student = await loadStudentProfile(studentId);
  if (!student) notFound();
  return { ...ctx, student };
}
