// Short-lived memory of who has just passed one of the proxy's gates,
// so the next few requests from the same user skip the database
// lookups behind it (proxy.js).
//
// Only passes are kept. Kept per server instance, in memory: another
// instance, or this one after a restart, simply looks the answer up
// again. Bounded, so a burst of distinct users cannot grow it without
// limit: at the cap the oldest entries go first.

export type Gate = 'role' | 'subscription';

export const GATE_PASS_TTL_MS = 30_000;
export const GATE_PASS_MAX_ENTRIES = 5_000;

export interface GatePasses {
  has(userId: string, gate: Gate): boolean;
  grant(userId: string, gate: Gate): void;
}

export function createGatePasses({
  ttlMs = GATE_PASS_TTL_MS,
  maxEntries = GATE_PASS_MAX_ENTRIES,
  now = Date.now,
}: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}): GatePasses {
  // Insertion order is age order: grant() re-inserts.
  const expiresAt = new Map<string, number>();
  const keyOf = (userId: string, gate: Gate) => `${gate}:${userId}`;

  return {
    has(userId, gate) {
      const key = keyOf(userId, gate);
      const until = expiresAt.get(key);
      if (until === undefined) return false;
      if (until > now()) return true;
      expiresAt.delete(key);
      return false;
    },
    grant(userId, gate) {
      const key = keyOf(userId, gate);
      expiresAt.delete(key);
      expiresAt.set(key, now() + ttlMs);
      while (expiresAt.size > maxEntries) {
        const oldest = expiresAt.keys().next().value;
        if (oldest === undefined) break;
        expiresAt.delete(oldest);
      }
    },
  };
}
