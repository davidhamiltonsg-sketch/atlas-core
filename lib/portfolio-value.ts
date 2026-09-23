/**
 * The one formula for total portfolio NAV: a caller-computed sum of holding values, plus the
 * owner's settled brokerage cash (see getCashBalanceSgd in lib/holdings-sync.ts).
 *
 * Before this existed, `holdings.reduce(...) + brokerCashSgd` was hand-copied into roughly ten
 * different places across the app — the cockpit (app/page.tsx), the SBR dashboard, the
 * Position Ledger, the Risk/Compliance/Mission Control pages, both forecast pages, and both
 * Look-through reports. One of those ten copies (the Look-through reports) simply omitted the
 * cash term, so its headline total silently diverged from the cockpit's own by exactly the
 * owner's cash balance — the same class of bug this file exists to make structurally
 * impossible: there is now exactly one place this arithmetic can go wrong.
 *
 * Call this instead of writing `+ brokerCashSgd` inline anywhere. scripts/check-nav-consistency.ts
 * greps for and fails on that inline pattern reappearing outside this file.
 */
export function totalNav(holdingsValueSum: number, brokerCashSgd: number): number {
  return holdingsValueSum + brokerCashSgd
}
