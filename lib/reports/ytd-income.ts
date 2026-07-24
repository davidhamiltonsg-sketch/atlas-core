import { db } from "@/lib/db"

export interface YtdIncomeAndCosts { dividends: number; fees: number; interest: number }

// Dividends, fees and interest received so far this calendar year, from the imported IBKR
// records (Dividend rows + immutable ledger FEE/INTEREST categories). Amounts are stored in
// the account base currency (SGD) — same as every other figure on the reports page. Returns
// null when nothing has been recorded so the page renders no empty-state noise. Dividend and
// IbkrLedgerEntry are per-user, not per-constitution, so this is identical for both portfolios.
export async function getYtdIncomeAndCosts(userId: string): Promise<YtdIncomeAndCosts | null> {
  const yearStart = new Date(new Date().getFullYear(), 0, 1)
  const [divAgg, ledgerRows] = await Promise.all([
    db.dividend.aggregate({ _sum: { amount: true }, where: { userId, paymentDate: { gte: yearStart } } }),
    db.ibkrLedgerEntry.findMany({ where: { userId, category: { in: ["FEE", "INTEREST"] }, date: { gte: yearStart } }, select: { category: true, amount: true, amountBase: true, fxRate: true } }),
  ])
  const dividends = divAgg._sum.amount ?? 0
  const baseOf = (r: { amount: number; amountBase: number | null; fxRate: number | null }) => r.amountBase ?? (r.fxRate ? r.amount * r.fxRate : r.amount)
  const fees = ledgerRows.filter((r) => r.category === "FEE").reduce((s, r) => s + baseOf(r), 0)
  const interest = ledgerRows.filter((r) => r.category === "INTEREST").reduce((s, r) => s + baseOf(r), 0)
  if (dividends === 0 && ledgerRows.length === 0) return null
  return { dividends, fees, interest }
}
