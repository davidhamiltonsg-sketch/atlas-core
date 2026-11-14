/**
 * Atlas Core — dashboard render budget.
 *
 * The cockpit (app/page.tsx getDashboardData) used to Promise.all() many
 * fetches — DB reads plus live Finnhub/Yahoo calls — directly in the render
 * path, with each individual fetch bounded at 8s but no bound on the whole.
 * A slow Finnhub + a slow Yahoo together could still make first paint
 * sluggish even though nothing hung forever.
 *
 * The rule now: cached data renders first, live data has a shared deadline.
 * - withDeadline(promise, ms, fallback): races a promise against a timer;
 *   on timeout returns the fallback (a stale-marked value), never throws.
 * - DASHBOARD_RENDER_BUDGET_MS (20s) is the shared budget for the live-price
 *   step of a dashboard render. It sits below the platform function ceiling
 *   and above the 8s per-fetch bound, so a single slow provider degrades to
 *   stale data instead of holding the whole page.
 *
 * Cached NAV (DB snapshots) is NOT behind this deadline — it is the data
 * that renders first; only the live-price overlay is deadline-bound, and a
 * timed-out overlay is shown as stale, exactly like a failed fetch.
 */
export const DASHBOARD_RENDER_BUDGET_MS = 20_000

/** Race `promise` against `ms`; return `fallback` on timeout. Never throws. */
export async function withDeadline<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms)
      }),
    ])
  } catch {
    return fallback
  } finally {
    if (timer) clearTimeout(timer)
  }
}
