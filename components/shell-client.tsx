"use client"

import { useState } from "react"
import { Sidebar } from "./sidebar"
import { Topbar } from "./topbar"
import type { ConstitutionId } from "@/lib/constitutions"
import Link from "next/link"
import { LayoutDashboard, Radar, ShieldCheck, Wallet, CalendarCheck } from "lucide-react"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

interface ShellClientProps {
  title: string
  subtitle?: string
  userName?: string
  isAdmin?: boolean
  constitutionId?: ConstitutionId
  canSwitchPortfolio?: boolean
  children: React.ReactNode
}

export function ShellClient({ title, subtitle, userName, isAdmin = false, constitutionId = "atlas-core", canSwitchPortfolio = false, children }: ShellClientProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const pathname = usePathname()
  // Five ritual slots: the monthly one-screen answer (/next) replaces Risk — Risk stays a
  // sidebar destination; the phone bar is for the monthly loop (see → act → verify).
  const mobileLinks = [
    { href: "/", label: "Overview", icon: LayoutDashboard, active: pathname === "/" },
    { href: "/next", label: "This month", icon: CalendarCheck, active: pathname === "/next" },
    { href: `/mission-control?portfolio=${constitutionId}`, label: "Mission", icon: Radar, active: pathname === "/mission-control" },
    { href: "/portfolio", label: "Activity", icon: Wallet, active: pathname === "/portfolio" },
    { href: "/compliance", label: "Compliance", icon: ShieldCheck, active: pathname === "/compliance" },
  ]

  return (
    <div data-theme={constitutionId === "silicon-brick-road" ? "sbr" : "atlas-core"} className="atlas-shell command-shell flex h-dvh min-h-dvh overflow-hidden print:block print:h-auto print:overflow-visible">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} isAdmin={isAdmin} constitutionId={constitutionId} />
      <div className="flex flex-1 flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
        <Topbar
          onMenuClick={() => setSidebarOpen(true)}
          title={title}
          subtitle={subtitle}
          userName={userName}
          constitutionId={constitutionId}
          canSwitchPortfolio={canSwitchPortfolio}
        />
        <main className="atlas-stage command-stage flex-1 overflow-y-auto px-4 pb-24 pt-5 lg:px-10 lg:pb-12 print:block print:h-auto print:overflow-visible print:p-0 reveal-stack"><div className="mx-auto w-full max-w-[1600px]">{children}</div></main>
        <nav className="atlas-mobile-nav fixed inset-x-3 bottom-[max(.75rem,env(safe-area-inset-bottom))] z-30 grid grid-cols-5 gap-1 rounded-full border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-1.5 shadow-[0_1px_2px_rgb(20_20_30/.05),0_12px_32px_-16px_rgb(20_20_30/.14)] lg:hidden" aria-label="Primary navigation">
          {mobileLinks.map(({href,label,icon:Icon,active})=><Link key={label} href={href} aria-label={label} aria-current={active?"page":undefined} className={cn(
            "flex min-h-12 flex-col items-center justify-center gap-1 rounded-full px-1 py-1 transition-colors",
            active
              ? "bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_10%,var(--deck-surface))] text-[var(--deck-accent, #a897ff)]"
              : "text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)]"
          )}><Icon className="h-[18px] w-[18px]" /><span className="text-[9px] font-bold leading-none">{label}</span></Link>)}
        </nav>
      </div>
    </div>
  )
}
