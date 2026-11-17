"use client"

import Link from "next/link"
import { Home, ChevronRight } from "lucide-react"
import type { ConstitutionId } from "@/lib/constitutions"

// Canonical breadcrumb label per top-level route. Sidebar.tsx uses slightly different wording
// per constitution (e.g. "Contributions" vs "Money you've added") — breadcrumbs stay neutral
// since they're a wayfinding aid, not the page's primary heading.
const ROUTE_LABELS: Record<string, string> = {
  "/next": "This month",
  "/mission-control": "Update Portfolio",
  "/portfolio": "Holdings & activity",
  "/contributions": "Contributions",
  "/reports": "Look-through report",
  "/risk": "Risk & concentration",
  "/forecast": "Forecast",
  "/retirement": "Retirement accounts",
  "/compliance": "Compliance & status",
  "/settings": "Settings",
  "/admin/users": "Users",
}

interface BreadcrumbsProps {
  pathname: string
  constitutionId?: ConstitutionId
}

/** Slim "Home › Current page" trail — gives users a location cue and a one-click way back
 *  to the cockpit without relying on the browser back button. Renders nothing on "/" itself.
 *  Portfolio-neutral by design: the accent comes from the --deck-accent token, never a
 *  hardcoded per-portfolio colour. */
export function Breadcrumbs({ pathname }: BreadcrumbsProps) {
  if (pathname === "/") return null

  // "/admin/users" -> also show the "Settings" parent segment, since that's where it lives in the sidebar.
  const segments: { href: string; label: string }[] = []
  if (pathname.startsWith("/admin")) segments.push({ href: "/settings", label: "Settings" })

  const label = ROUTE_LABELS[pathname] ?? pathname.slice(1).split("/").pop()?.replace(/-/g, " ") ?? pathname
  segments.push({ href: pathname, label })

  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[11px] text-[var(--deck-soft, #8890a3)] mb-1 min-w-0">
      <Link
        href="/"
        className="flex items-center gap-1 shrink-0 hover:text-[var(--deck-accent, #a897ff)] transition-colors"
        aria-label="Portfolio overview"
      >
        <Home className="h-3 w-3" />
      </Link>
      {segments.map((seg, i) => (
        <span key={seg.href} className="flex items-center gap-1.5 min-w-0">
          <ChevronRight className="h-3 w-3 shrink-0 opacity-50" />
          {i === segments.length - 1
            ? <span className="truncate font-medium text-[var(--deck-text, #edeff3)]">{seg.label}</span>
            : <Link href={seg.href} className="truncate hover:text-[var(--deck-accent, #a897ff)] transition-colors">{seg.label}</Link>
          }
        </span>
      ))}
    </nav>
  )
}
