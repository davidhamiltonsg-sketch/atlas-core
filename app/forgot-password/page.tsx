"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { forgotPasswordAction } from "./actions"
import { AtlasCoreMark } from "@/components/brand/brand-mark"
import { Mail, ArrowLeft, CheckCircle2 } from "lucide-react"

export default function ForgotPasswordPage() {
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [isPending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const result = await forgotPasswordAction(formData)
      if (result?.error) setError(result.error)
      else setSent(true)
    })
  }

  return (
    <div data-theme="atlas-core" className="min-h-screen flex items-center justify-center bg-[var(--deck-bg, #050710)] px-4">
      <div className="w-full max-w-sm">
        {/* Logo — same static universe mark as sign-in; no portfolio badge pre-login */}
        <div className="flex flex-col items-center mb-8">
          <AtlasCoreMark className="mb-4 h-16 w-16" />
          <h1 className="text-xl font-semibold tracking-tight text-[var(--deck-text, #edeff3)]">Forgot password</h1>
          <p className="text-xs text-[var(--deck-soft, #8890a3)] mt-1">Enter your email to receive a reset link</p>
        </div>

        <div className="rounded-[14px] card-lux p-6">
          {sent ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <div className="h-12 w-12 rounded-full bg-[#E9F4EC] flex items-center justify-center">
                <CheckCircle2 className="h-6 w-6 text-[#1F7A4D]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--deck-text, #edeff3)]">Check your email</p>
                <p className="text-xs text-[var(--deck-soft, #8890a3)] mt-1 leading-relaxed">
                  If that email is registered, you&apos;ll receive a reset link shortly. It expires in 1 hour.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-medium text-[var(--deck-soft, #8890a3)] mb-1.5">Email</label>
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-bg, #050710)] px-3 py-2.5 text-sm text-[var(--deck-text, #edeff3)] outline-none transition-colors placeholder:text-[var(--deck-faint, #7e879c)] focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)]"
                  placeholder="you@example.com"
                 id="email"/>
              </div>

              {error && (
                <div className="rounded-[10px] border border-[rgba(255,143,143,.35)] border-l-2 border-l-[#ff8f8f] bg-[rgba(255,143,143,.12)] px-3 py-2.5 text-xs text-[#ff8f8f]">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                className="btn-brand w-full min-h-11 flex items-center justify-center gap-2 rounded-[10px] disabled:opacity-60 text-sm font-semibold py-2.5"
              >
                <Mail className="h-3.5 w-3.5" />
                {isPending ? "Sending…" : "Send reset link"}
              </button>
            </form>
          )}
        </div>

        <div className="flex justify-center mt-5">
          <Link href="/login" className="flex items-center gap-1.5 text-xs text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)] transition-colors">
            <ArrowLeft className="h-3 w-3" />
            Back to sign in
          </Link>
        </div>
      </div>
    </div>
  )
}
