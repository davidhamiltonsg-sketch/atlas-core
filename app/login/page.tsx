"use client"

import { Suspense, useState, useTransition } from "react"
import Link from "next/link"
import { loginAction } from "./actions"
import { AtlasCoreMark } from "@/components/brand/brand-mark"
import { Lock } from "lucide-react"

// Login-first routing: the sign-in page is deliberately portfolio-neutral.
// Which portfolio opens (Atlas Core or Silicon Brick Road) is decided AFTER
// authentication, from the signed-in identity (lib/constitutions.ts
// constitutionIdForEmail + lib/active-portfolio.ts homePortfolioId). Showing a
// portfolio name, mark or email placeholder here would leak, pre-login, which
// portfolio a visitor is expected to reach. The portfolio mark is therefore
// only shown once the user is known (see lib/session.ts setPortfolioHint).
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
  const Mark = AtlasCoreMark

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
    <div data-theme={meta.theme} className="min-h-screen flex items-center justify-center bg-[var(--deck-bg,#F7F6F3)] px-4">
      <div className="w-full max-w-sm">
        {/* Logo — static mark; brass universe accent only in the wordmark */}
        <div className="flex flex-col items-center mb-8">
          <Mark className="mb-4 h-16 w-16" />
          <h1 className="gradient-text-universe text-xl font-semibold tracking-tight">{meta.name}</h1>
          <p className="text-xs text-[var(--deck-soft,#5B6068)] mt-1">{meta.version}</p>
        </div>

        {/* Form */}
        <div className="rounded-[14px] card-lux p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-medium text-[var(--deck-soft,#5B6068)] mb-1.5">
                Email
              </label>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line,#E4E0D8)] bg-white px-3 py-2.5 text-sm text-[var(--deck-text,#17181C)] outline-none transition-colors placeholder:text-[var(--deck-soft,#5B6068)] focus:border-[var(--deck-accent,#453BA8)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent,#453BA8)_35%,transparent)]"
                placeholder={meta.placeholder}
               id="email"/>
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-medium text-[var(--deck-soft,#5B6068)] mb-1.5">
                Password
              </label>
              <input
                type="password"
                name="password"
                required
                autoComplete="current-password"
                className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line,#E4E0D8)] bg-white px-3 py-2.5 text-sm text-[var(--deck-text,#17181C)] outline-none transition-colors placeholder:text-[var(--deck-soft,#5B6068)] focus:border-[var(--deck-accent,#453BA8)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent,#453BA8)_35%,transparent)]"
                placeholder="••••••••"
               id="password"/>
            </div>

            {error && (
              <div className="rounded-[10px] border border-[#EFC5C1] border-l-2 border-l-[#B3261E] bg-[#FCECEA] px-3 py-2.5 text-xs text-[#B3261E]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isPending}
              className="btn-brand w-full min-h-11 flex items-center justify-center gap-2 rounded-[10px] disabled:opacity-60 text-sm font-semibold py-2.5"
            >
              <Lock className="h-3.5 w-3.5" />
              {isPending ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        <div className="flex justify-center mt-5">
          <Link href="/forgot-password" className="text-xs text-[var(--deck-soft,#5B6068)] hover:text-[var(--deck-text,#17181C)] transition-colors">
            Forgot password?
          </Link>
        </div>

        <p className="text-center text-[11px] text-[var(--deck-soft,#5B6068)] mt-4">
          {meta.footer}
        </p>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--deck-bg,#F7F6F3)]" />}>
      <LoginForm />
    </Suspense>
  )
}
