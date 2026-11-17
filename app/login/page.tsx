"use client"

import { Suspense, useState, useTransition } from "react"
import Link from "next/link"
import { loginAction } from "./actions"
import { AtlasUniverseMark } from "@/components/brand/brand-mark"
import { Lock } from "lucide-react"

// Login-first routing: the sign-in page is deliberately portfolio-neutral.
// Which portfolio opens (Atlas Core or Silicon Brick Road) is decided AFTER
// authentication, from the signed-in identity (lib/constitutions.ts
// constitutionIdForEmail + lib/active-portfolio.ts homePortfolioId). Showing a
// portfolio name, mark or email placeholder here would leak, pre-login, which
// portfolio a visitor is expected to reach. The mark shown is therefore the
// ATLAS UNIVERSE mark — the meta-brand (two interlocking rings, one gold
// star): it belongs to neither book, so the page reads as the front door to
// both, not as Atlas Core's login. Part 2 swapped the Atlas Core crest for
// the Universe crest for exactly that reason; the page stays neutral.
const LOGIN_META = {
  theme: "atlas-core",
  name: "Atlas Universe",
  version: "Sign in to continue",
  placeholder: "you@example.com",
  footer: "A private investment dashboard. Access is restricted.",
} as const

function LoginForm() {
  // Note: the ?portfolio= query parameter is intentionally ignored here. It
  // used to select the login page's branding pre-authentication; that leaked
  // the target portfolio. The authenticated identity decides the portfolio.
  const meta = LOGIN_META
  const Mark = AtlasUniverseMark

  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const result = await loginAction(formData)
      if (result?.error) setError(result.error)
    })
  }

  return (
    <div data-theme={meta.theme} className="login-ink min-h-screen flex items-center justify-center bg-[var(--deck-bg, #050710)] px-4 py-10">
      <div className="w-full max-w-sm">
        {/* Logo — constitution register: gold kicker with the document's gold
            rule, large serif wordmark, grey-blue subcopy. Portfolio-neutral
            by design (see the comment on LOGIN_META above): no portfolio
            name, mark or email placeholder leaks pre-login. */}
        <div className="login-anim login-d1 flex flex-col items-center mb-8 text-center">
          <Mark className="brand-resolve mb-5 h-16 w-16" />
          <p className="login-kicker">OWNER-GOVERNED · PRIVATE</p>
          <h1 className="type-h1 text-[var(--deck-text, #edeff3)] mt-3">{meta.name}</h1>
          <p className="type-small leading-relaxed text-[var(--deck-soft, #8890a3)] mt-2 max-w-[280px]">Two constitutions, one discipline. Sign in to open your book.</p>
        </div>

        {/* Form */}
        <div className="login-anim login-d2 rounded-[14px] card-lux p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block type-caption font-medium text-[var(--deck-soft, #8890a3)] mb-1.5">
                Email
              </label>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-bg, #050710)] px-3 py-2.5 text-sm text-[var(--deck-text, #edeff3)] outline-none transition-colors placeholder:text-[var(--deck-faint, #7e879c)] focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)]"
                placeholder={meta.placeholder}
               id="email"/>
            </div>

            <div>
              <label htmlFor="password" className="block type-caption font-medium text-[var(--deck-soft, #8890a3)] mb-1.5">
                Password
              </label>
              <input
                type="password"
                name="password"
                required
                autoComplete="current-password"
                className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-bg, #050710)] px-3 py-2.5 text-sm text-[var(--deck-text, #edeff3)] outline-none transition-colors placeholder:text-[var(--deck-faint, #7e879c)] focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)]"
                placeholder="••••••••"
               id="password"/>
            </div>

            {error && (
              <div className="rounded-[10px] border border-[rgba(255,143,143,.35)] border-l-2 border-l-[#ff8f8f] bg-[rgba(255,143,143,.12)] px-3 py-2.5 type-caption text-[#ff8f8f]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isPending}
              className="btn-brand w-full min-h-11 flex items-center justify-center gap-2 rounded-[10px] disabled:opacity-60 type-small font-semibold py-2.5"
            >
              <Lock className="h-3.5 w-3.5" />
              {isPending ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        <div className="login-anim login-d3 flex justify-center mt-5">
          <Link href="/forgot-password" className="type-caption text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)] transition-colors">
            Forgot password?
          </Link>
        </div>

        <p className="login-anim login-d4 text-center type-caption leading-relaxed text-[var(--deck-faint, #7e879c)] mt-4">
          {meta.footer}
        </p>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--deck-bg, #050710)]" />}>
      <LoginForm />
    </Suspense>
  )
}
