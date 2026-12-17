import { headers } from "next/headers"

// In-memory fixed-window limiter. State is per server instance, so this slows
// abuse rather than guaranteeing a global cap; use a shared store for that.
type Entry = { count: number; resetAt: number }
const buckets = new Map<string, Entry>()
const MAX_KEYS = 10_000

function current(key: string): Entry | undefined {
  const entry = buckets.get(key)
  if (entry && entry.resetAt <= Date.now()) {
    buckets.delete(key)
    return undefined
  }
  return entry
}

/** Minutes until the key is usable again, or 0 if it is under the limit. */
export function limitedFor(key: string, max: number): number {
  const entry = current(key)
  return entry && entry.count >= max ? Math.ceil((entry.resetAt - Date.now()) / 60_000) : 0
}

export function recordHit(key: string, windowMs: number) {
  const entry = current(key)
  if (entry) {
    entry.count += 1
    return
  }
  // Bound memory: drop the oldest key once full.
  if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value as string)
  buckets.set(key, { count: 1, resetAt: Date.now() + windowMs })
}

export function clearHits(key: string) {
  buckets.delete(key)
}

export async function clientIp(): Promise<string> {
  const store = await headers()
  return store.get("x-real-ip") ?? store.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown"
}
