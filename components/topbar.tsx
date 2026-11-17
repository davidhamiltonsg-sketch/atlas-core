"use client"

import { ATLAS_CORE, SILICON_BRICK_ROAD } from "@/lib/constitutions"
import { Menu, LogOut, User } from "lucide-react"
import { usePathname } from "next/navigation"
import { logoutAction } from "@/app/logout-action"
import { selectPortfolio } from "@/app/actions/portfolio-selection"
import { Breadcrumbs } from "@/components/breadcrumbs"
import type { ConstitutionId } from "@/lib/constitutions"

interface TopbarProps {
  onMenuClick: () => void
  title: string
  subtitle?: string
  userName?: string
  constitutionId?: ConstitutionId
  canSwitchPortfolio?: boolean
}

const VERSION_PILL = {
  cls: "border-[var(--deck-line, #1d2536)] bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_8%,var(--deck-surface))] text-[var(--deck-accent, #a897ff)]",
  dot: "bg-[var(--deck-accent, #a897ff)]",
} as const

export function Topbar({ onMenuClick, title, subtitle, userName, constitutionId = "atlas-core", canSwitchPortfolio = false }: TopbarProps) {
  const pillLabel = `v${constitutionId === "silicon-brick-road" ? SILICON_BRICK_ROAD.version : ATLAS_CORE.version}`
  const pathname = usePathname()
  return (
    <header data-topbar className="atlas-topbar flex h-[72px] shrink-0 items-center gap-4 border-b border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-4 lg:px-7">
      <button
        onClick={onMenuClick}
        className="lg:hidden flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--deck-soft, #8890a3)] hover:bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_8%,var(--deck-surface))] hover:text-[var(--deck-text, #edeff3)] transition-colors"
        aria-label="Open menu"
      >
        <Menu className="h-4 w-4" />
      </button>

      <div className="flex-1 min-w-0">
        <Breadcrumbs pathname={pathname} constitutionId={constitutionId} />
        <h1 className="text-xl font-bold leading-tight tracking-tight text-[var(--deck-text, #edeff3)] truncate">{title}</h1>
        {subtitle && (
          <p className="mt-1 text-xs text-[var(--deck-soft, #8890a3)] truncate">{subtitle}</p>
        )}
      </div>

      {/* Right: user + version pill + logout */}
      <div className="shrink-0 flex items-center gap-2">
        {userName && canSwitchPortfolio && (
          <form action={selectPortfolio}>
            <input type="hidden" name="returnTo" value={pathname} />
            <select
              name="portfolio"
              value={constitutionId}
              onChange={(event) => event.currentTarget.form?.requestSubmit()}
              aria-label="Active portfolio"
              className="h-11 min-h-11 max-w-[132px] rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-2 text-[11px] font-semibold text-[var(--deck-text, #edeff3)] outline-none focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)] sm:max-w-none"
            >
              <option value="atlas-core">Atlas Core</option>
              <option value="silicon-brick-road">Silicon Brick Road</option>
            </select>
          </form>
        )}
        <span className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${VERSION_PILL.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${VERSION_PILL.dot}`} />
          {pillLabel}
        </span>

        {userName && (
          <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[var(--deck-soft, #8890a3)]">
            <User className="h-3 w-3" />
            <span className="max-w-[100px] truncate">{userName}</span>
          </div>
        )}

        <form action={logoutAction}>
          <button
            type="submit"
            className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[var(--deck-soft, #8890a3)] hover:bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_8%,var(--deck-surface))] hover:text-[var(--deck-text, #edeff3)] transition-colors"
            title="Sign out" aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </header>
  )
}
