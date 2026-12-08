// Sign in as, end to end (lib/act-as/core.ts).
//
// The seeded tutor opens their student, signs in as them, sees the
// student's dashboard with the marker, is kept out of account
// settings, and exits back to the page they started from. Throughout,
// the browser holds only the tutor's own session: the student's lives
// in the database and is swapped in by the proxy.
//
// Starting a session mints a login for the student with the service
// role, so this needs a working SUPABASE_SERVICE_ROLE_KEY. CI has one;
// a local .env.local with the placeholder key skips the walk.
//
// Fixtures: teacher → student1 (on the roster), student2 (not).
// The spec leaves nothing behind except ended rows in act_as_sessions.

import { test, expect, type BrowserContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { USERS } from './helpers/fixtures';

const TEACHER_STATE = path.join(process.cwd(), 'tests', '.auth', 'teacher.json');

type CookieLike = { name: string; value: string };

/** The Supabase session held in a cookie jar (chunked or not). */
function sessionIn(cookies: CookieLike[]): { access_token?: string; user?: { id?: string } } | null {
  const parts = cookies
    .filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name))
    .sort((a, b) => Number(a.name.split('.').pop()) - Number(b.name.split('.').pop()));
  if (parts.length === 0) return null;
  const joined = parts.map((c) => c.value).join('');
  try {
    const raw = joined.startsWith('base64-')
      ? Buffer.from(joined.slice('base64-'.length), 'base64url').toString('utf8')
      : decodeURIComponent(joined);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function browserSessionUserId(context: BrowserContext): Promise<string | null> {
  return sessionIn(await context.cookies())?.user?.id ?? null;
}

/** NEXT_PUBLIC_SUPABASE_URL / ANON_KEY, falling back to .env.local. */
function supabaseEnv(): { url: string; anonKey: string } | null {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    try {
      const raw = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8');
      for (const line of raw.split('\n')) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (!m) continue;
        const val = m[2].replace(/^["']|["']$/g, '');
        if (m[1] === 'NEXT_PUBLIC_SUPABASE_URL' && !url) url = val;
        if (m[1] === 'NEXT_PUBLIC_SUPABASE_ANON_KEY' && !anonKey) anonKey = val;
      }
    } catch {
      // no .env.local — fall through
    }
  }
  return url && anonKey ? { url, anonKey } : null;
}

/** Call a database function as the seeded tutor. */
async function teacherRpc(fn: string, args: unknown): Promise<{ status: number; text: string }> {
  const env = supabaseEnv();
  const state = JSON.parse(fs.readFileSync(TEACHER_STATE, 'utf8')) as { cookies: CookieLike[] };
  const token = sessionIn(state.cookies)?.access_token;
  if (!env || !token) return { status: 0, text: 'no Supabase env or tutor session (run the setup project)' };
  const res = await fetch(`${env.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  return { status: res.status, text: await res.text() };
}

test.describe('Sign in as', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(90_000);

  test('a tutor signs in as their student and exits', async ({ page, context }) => {
    const studentPage = `/tutor/students/${USERS.student1.id}`;
    await page.goto(studentPage);
    const start = page.getByRole('button', { name: /^Sign in as /i });
    await expect(start).toBeVisible();
    await start.click();

    const failed = page.getByRole('alert').filter({ hasText: /could not|can.t|not allowed|too many/i });
    const outcome = await Promise.race([
      page.waitForURL('**/dashboard', { timeout: 30_000 }).then(() => 'started' as const),
      failed.waitFor({ timeout: 30_000 }).then(() => 'failed' as const),
    ]);
    if (outcome === 'failed') {
      const message = (await failed.textContent()) ?? '';
      test.skip(!process.env.CI, `needs a working SUPABASE_SERVICE_ROLE_KEY locally: ${message}`);
      throw new Error(`Sign in as did not start: ${message}`);
    }

    // The student's dashboard, with the marker over it.
    const marker = page.getByRole('region', { name: /signed in as/i });
    await expect(marker).toBeVisible();
    await expect(marker.getByRole('button', { name: 'Exit' })).toBeVisible();

    // The browser still holds the TUTOR's session, plus an httpOnly
    // cookie that says nothing by itself.
    expect(await browserSessionUserId(context)).toBe(USERS.teacher.id);
    const actAs = (await context.cookies()).find((c) => c.name === 'sw-act-as');
    expect(actAs?.httpOnly).toBe(true);

    // The tutor tree bounces a student, so this proves who the app sees.
    await page.goto('/tutor/dashboard');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page).not.toHaveURL(/\/tutor\//);

    // Account settings stay closed during a session.
    await page.goto('/account');
    await expect(page).toHaveURL(/\/dashboard$/);

    // Exit goes back to where the session started, as the tutor.
    await page.getByRole('region', { name: /signed in as/i }).getByRole('button', { name: 'Exit' }).click();
    await page.waitForURL(`**${studentPage}`, { timeout: 30_000 });
    await expect(page.getByRole('region', { name: /signed in as/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Sign in as /i })).toBeVisible();
    expect((await context.cookies()).find((c) => c.name === 'sw-act-as')).toBeUndefined();
    expect(await browserSessionUserId(context)).toBe(USERS.teacher.id);
  });

  test('the database refuses a student who is not on the tutor’s roster', async () => {
    const allowed = await teacherRpc('can_act_as', { p_target: USERS.student1.id });
    test.skip(allowed.status === 0, allowed.text);
    expect(allowed.text.trim()).toBe('true');

    for (const target of [USERS.student2.id, USERS.admin.id, USERS.teacher.id]) {
      const check = await teacherRpc('can_act_as', { p_target: target });
      expect(check.text.trim(), `can_act_as(${target})`).toBe('false');
    }

    // Recording a session directly is refused the same way.
    const begin = await teacherRpc('act_as_begin', {
      p_target: USERS.student2.id,
      p_secret_hash: 'a'.repeat(64),
      p_session_cookies: [{ name: 'sb-x-auth-token', value: 'x' }],
    });
    expect(begin.status).toBe(403);
    expect(begin.text).toContain('42501');
  });
});
