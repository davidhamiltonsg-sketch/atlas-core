/**
 * Short-lived, single-use, in-process cache of a previewed Flex report.
 *
 * One Closing Refresh makes FOUR live Flex requests today: preview positions, commit
 * positions, preview activity, commit activity. Positions and activity are separate
 * SendRequest/GetStatement round trips — up to three GetStatement polls apiece — so a single
 * refresh can cost up to eight IBKR requests on one token. That burst, not how OFTEN a user
 * refreshes, is why error 1018 ("Too many requests have been made from this token") kept
 * recurring even after the 6-hour rate gate went in (#80): the gate limits how often a
 * refresh may run, not how many requests one refresh costs.
 *
 * The commit re-fetches deliberately — "confirmation selects positions; it never authorises
 * client-supplied money values" (see the PUT handlers in app/api/sync-ibkr/*) — so the fix
 * is not to trust the client's preview payload. It is to skip the SECOND live fetch and
 * reuse the report this server already pulled, seconds earlier, for the same owner and the
 * same portfolio.
 *
 * In-process rather than DB-backed, on purpose. This app's schema is applied by a
 * hand-written CREATE-TABLE-IF-NOT-EXISTS script (scripts/init-db.mjs) that only runs
 * against a local SQLite file — there is no reproducible path to add a table to the live
 * Turso database without a manual, unreviewed ALTER against production. A miss here is never
 * wrong, only slower: it falls back to a fresh Flex fetch exactly as before this cache
 * existed, so a commit's correctness never depends on the cache surviving. What it depends
 * on is something weaker: the same serverless instance handling a preview and the confirm
 * that follows it, typically seconds apart, on an app one owner opens a few times a week —
 * which is the common case, not a guarantee, and every caller is written to treat a miss as
 * routine rather than exceptional.
 */

interface CacheEntry<T> {
  value: T
  expiresAt: number
}

/** Long enough to read a preview and click confirm; short enough that "fresh" still means something. */
const TTL_MS = 3 * 60 * 1000

const cache = new Map<string, CacheEntry<unknown>>()

function cacheKey(kind: string, ownerId: string, constitutionId: string): string {
  return `${kind}:${constitutionId}:${ownerId}`
}

export function cacheFlexPreview<T>(kind: string, ownerId: string, constitutionId: string, value: T): void {
  cache.set(cacheKey(kind, ownerId, constitutionId), { value, expiresAt: Date.now() + TTL_MS })
}

/**
 * Single-use: a hit is deleted immediately, so a commit consumes the exact report the owner
 * reviewed at most once. A repeated confirm click, a second tab, or a retry after a failed
 * write all fall through to a fresh fetch rather than silently replaying a stale report.
 */
export function takeFlexPreview<T>(kind: string, ownerId: string, constitutionId: string): T | null {
  const key = cacheKey(kind, ownerId, constitutionId)
  const entry = cache.get(key)
  if (!entry) return null
  cache.delete(key)
  if (entry.expiresAt < Date.now()) return null
  return entry.value as T
}
