// Sign in as ("act as") — the pure pieces.
//
// A tutor, manager, or admin can use the app as someone they
// supervise. The design keeps the target's login out of the staff
// member's browser:
//
//   - The browser holds one opaque httpOnly cookie, `sw-act-as`
//     ("<session id>.<secret>"), next to the staff member's own
//     untouched session cookies.
//   - The target's real Supabase session lives in the database
//     (act_as_sessions.session_cookies), encrypted. On each request
//     the proxy asks the database for it (act_as_resolve, as the staff
//     member) and passes it, still encrypted, to the app in a request
//     header.
//   - Decrypting takes two things that are never in the same place
//     outside this server: a server-only key, and the secret in the
//     staff member's cookie. The database has neither (it stores only
//     a hash of the secret), and the staff member has only the secret
//     — so calling act_as_resolve by hand yields ciphertext, not a
//     login.
//   - The server Supabase client (lib/supabase/server.ts) reads its
//     session from that header instead of the browser's cookies. The
//     app then runs as the target, RLS included, with no other code
//     aware of it except the few guard rails that read
//     AuthContext.actingAs.
//
// Why a header and not a rewritten Cookie header: Next re-sends a
// request's headers to itself when a Server Action redirects (to
// render the destination). A rewritten Cookie header would come back
// looking like a browser signed in as the target; with the browser's
// cookies left alone, that internal request is resolved again from
// scratch exactly like the original one.
//
// Losing the cookie, an expired session, or a failed check all fall
// back to the staff member's own account — never to a bare session
// for the target.
//
// This module has no Next.js or Supabase imports so the proxy, server
// code, and unit tests can all use it. See also ./overlay.ts (the
// per-request swap), ./actions.ts (start and exit), and the migration
// 20261207150000_act_as_sessions.sql (the rule and the audit table).

/** Browser cookie: `<session id>.<secret>`. httpOnly. */
export const ACT_AS_COOKIE = 'sw-act-as';

/** Request header the proxy sets on the forwarded request while a
 *  session is in effect; its value is the staff member's user id. The
 *  proxy strips any inbound copy, so server code may trust it. */
export const ACT_AS_ACTOR_HEADER = 'x-act-as-actor';

/** Request header carrying the target's session cookies, sealed
 *  (sealSession below), from the proxy to the server Supabase client.
 *  Set and stripped together with ACT_AS_ACTOR_HEADER; never sent to
 *  or accepted from a browser. */
export const ACT_AS_SESSION_HEADER = 'x-act-as-session';

/** Session length. Mirrors `interval '2 hours'` in act_as_begin; the
 *  database is the authority, this only sizes the cookie's lifetime. */
export const ACT_AS_TTL_SECONDS = 2 * 60 * 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export interface ActAsCookie {
  id: string;
  secret: string;
}

/** Parse the `sw-act-as` cookie. Anything malformed is null. */
export function parseActAsCookie(raw: string | null | undefined): ActAsCookie | null {
  if (typeof raw !== 'string') return null;
  const dot = raw.indexOf('.');
  if (dot < 0) return null;
  const id = raw.slice(0, dot);
  const secret = raw.slice(dot + 1);
  if (!UUID_RE.test(id) || !SECRET_RE.test(secret)) return null;
  return { id: id.toLowerCase(), secret };
}

export function formatActAsCookie(id: string, secret: string): string {
  return `${id}.${secret}`;
}

/** 32 random bytes, base64url (43 characters). */
export function newActAsSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** sha256 of a UTF-8 string, lowercase hex — the same digest the
 *  act_as_* functions compute in SQL. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ──────────────────────────────────────────────────────────────
// Supabase session cookies
// ──────────────────────────────────────────────────────────────

/** `sb-<project>-auth-token`, optionally chunked (`.0`, `.1`, …). The
 *  PKCE `-code-verifier` cookie is deliberately not matched: it belongs
 *  to whoever is at the keyboard. */
const AUTH_COOKIE_RE = /^sb-[A-Za-z0-9_-]+-auth-token(?:\.\d+)?$/;

export function isSupabaseAuthCookie(name: string): boolean {
  return AUTH_COOKIE_RE.test(name);
}

// A type alias, not an interface: it has to be assignable to the
// generated `Json` type when it is passed to the act_as_* functions.
export type StoredCookie = {
  name: string;
  value: string;
};

/**
 * The target's session cookies, held in memory for one request (or for
 * the moment a session is minted). It is the cookie store handed to a
 * Supabase server client in place of the browser's, so whatever that
 * client writes — the first sign-in, an hourly token refresh — lands
 * here and can be saved back to the database, never sent to a browser.
 */
export class SessionCookieJar {
  private readonly cookies = new Map<string, string>();
  /** True once anything changed since construction. */
  dirty = false;

  /** Rebuild from act_as_sessions.session_cookies. Entries that are not
   *  Supabase session cookies are dropped. */
  static from(stored: unknown): SessionCookieJar {
    const jar = new SessionCookieJar();
    if (Array.isArray(stored)) {
      for (const entry of stored as unknown[]) {
        if (!entry || typeof entry !== 'object') continue;
        const { name, value } = entry as Record<string, unknown>;
        if (typeof name !== 'string' || typeof value !== 'string') continue;
        if (!value || !isSupabaseAuthCookie(name)) continue;
        jar.cookies.set(name, value);
      }
    }
    return jar;
  }

  get size(): number {
    return this.cookies.size;
  }

  getAll(): StoredCookie[] {
    return Array.from(this.cookies, ([name, value]) => ({ name, value }));
  }

  /** Apply a Supabase client's cookie writes. An empty value is a
   *  delete (that is how the client clears a stale chunk). */
  apply(updates: ReadonlyArray<{ name: string; value: string }>): void {
    for (const { name, value } of updates) {
      if (!isSupabaseAuthCookie(name)) continue;
      if (value) {
        if (this.cookies.get(name) !== value) {
          this.cookies.set(name, value);
          this.dirty = true;
        }
      } else if (this.cookies.delete(name)) {
        this.dirty = true;
      }
    }
  }

  toJSON(): StoredCookie[] {
    return this.getAll();
  }
}

// ──────────────────────────────────────────────────────────────
// Sealing the target's session
// ──────────────────────────────────────────────────────────────
//
// The target's session cookies are a login. They are stored and
// passed around only sealed: AES-256-GCM under a key derived (HKDF)
// from a server-only secret and the per-session secret in the staff
// member's cookie. The server-only secret is the service-role key —
// already present wherever a session can be started, never sent to a
// browser — so there is no extra environment variable to manage.
// Rotating it ends any open sessions (they stop decrypting).

const SEAL_VERSION = 'v1';
const SEAL_INFO = 'studyworks/act-as/session-cookies/v1';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sealingKey(sessionSecret: string, serverSecret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', encoder.encode(serverSecret), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(sessionSecret), info: encoder.encode(SEAL_INFO) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypt the target's session cookies for storage and for the
 * ACT_AS_SESSION_HEADER. `sessionSecret` is the secret half of the
 * `sw-act-as` cookie; `serverSecret` is the service-role key.
 * Returns printable ASCII: `v1.<iv>.<ciphertext>`.
 */
export async function sealSession(
  cookies: ReadonlyArray<StoredCookie>,
  sessionSecret: string,
  serverSecret: string,
): Promise<string> {
  if (!sessionSecret || !serverSecret) throw new Error('sealSession needs both secrets');
  const key = await sealingKey(sessionSecret, serverSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(cookies));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return `${SEAL_VERSION}.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypt a sealed session back into a jar. Null for anything that
 * does not open: wrong secret, wrong server key, tampering, junk.
 */
export async function openSession(
  sealed: unknown,
  sessionSecret: string,
  serverSecret: string,
): Promise<SessionCookieJar | null> {
  if (typeof sealed !== 'string' || !sessionSecret || !serverSecret) return null;
  const [version, ivText, dataText, ...rest] = sealed.split('.');
  if (version !== SEAL_VERSION || !ivText || !dataText || rest.length > 0) return null;
  try {
    const key = await sealingKey(sessionSecret, serverSecret);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(ivText) },
      key,
      fromBase64Url(dataText),
    );
    const jar = SessionCookieJar.from(JSON.parse(new TextDecoder().decode(plaintext)));
    return jar.size > 0 ? jar : null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Paths
// ──────────────────────────────────────────────────────────────

/** Where a session lands: the target's own home. */
export function actAsHomePath(role: string | null | undefined): string {
  switch (role) {
    case 'admin':
      return '/admin';
    case 'teacher':
    case 'manager':
      return '/tutor/dashboard';
    case 'practice':
      return '/practice/start';
    case 'contributor':
      return '/contribute';
    default:
      return '/dashboard';
  }
}

// Surfaces that stay closed while signed in as someone else: account
// settings (login email, tutor links), billing, and the sign-in pages.
// These are the changes that would outlive the session or move money.
// /subscribe stays open — an unsubscribed student is sent there, and
// seeing that is the point — but checkout itself is under /api/billing.
const BLOCKED_PREFIXES = ['/account', '/auth', '/login', '/api/billing'];

export function isActAsBlockedPath(pathname: string): boolean {
  return BLOCKED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** A same-site path to go back to, or null. Rejects "//host" and
 *  "/\host", which browsers treat as another origin. */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  return raw;
}

// ──────────────────────────────────────────────────────────────
// Who may act as whom (UI mirror)
// ──────────────────────────────────────────────────────────────

/**
 * The role half of the rule, for deciding whether a button is worth
 * rendering. The database's can_act_as() is the authority: it also
 * checks the relationship (this tutor's student, this manager's tutor).
 */
export function roleMayActAs(
  actorRole: string | null | undefined,
  targetRole: string | null | undefined,
): boolean {
  if (!targetRole) return false;
  if (actorRole === 'admin') return true;
  if (actorRole === 'manager') return ['teacher', 'student', 'practice'].includes(targetRole);
  if (actorRole === 'teacher') return ['student', 'practice'].includes(targetRole);
  return false;
}

// ──────────────────────────────────────────────────────────────
// Reading the audit log
// ──────────────────────────────────────────────────────────────

/**
 * Was this auth timestamp (last sign-in, password-link sent) produced
 * by a staff sign-in-as session rather than by the account's owner?
 * Starting a session mints a login for the target, which moves both.
 */
export function isStaffSessionTimestamp(
  timestamp: string | null | undefined,
  history: ReadonlyArray<{ startedAt: string }>,
): boolean {
  if (!timestamp) return false;
  const at = new Date(timestamp).getTime();
  if (Number.isNaN(at)) return false;
  // The mint happens a moment before the session row is written.
  return history.some((h) => {
    const started = new Date(h.startedAt).getTime();
    return at <= started + 5_000 && at >= started - 60_000;
  });
}
