"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Suspense } from "react"
import { resetPasswordAction } from "./actions"
import { AtlasCoreMark } from "@/components/brand/brand-mark"
import { Lock, Eye, EyeOff } from "lucide-react"

function ResetPasswordForm() {
  const searchParams = useSearchParams()
  const token = searchParams.get("token") ?? ""

  const [error, setError] = useState<string | null>(null)
  const [showPwd, setShowPwd] = useState(false)
  const [isPending, startTransition] = useTransition()

  if (!token) {
    return (
      <div className="text-center">
        <p className="text-sm text-[var(--deck-soft, #8890a3)]">Invalid reset link. Please request a new one.</p>
        <Link href="/forgot-password" className="mt-3 inline-block text-xs text-[var(--deck-accent, #a897ff)] underline">
          Request new link
        </Link>
      </div>
    )
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    formData.set("token", token)
    startTransition(async () => {
      const result = await resetPasswordAction(formData)
      if (result?.error) setError(result.error)
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="password" className="block text-xs font-medium text-[var(--deck-soft, #8890a3)] mb-1.5">New Password</label>
        <div className="relative">
          <input
            type={showPwd ? "text" : "password"}
            name="password"
            required
            minLength={8}
            autoComplete="new-password"
            className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-bg, #050710)] px-3 py-2.5 pr-10 text-sm text-[var(--deck-text, #edeff3)] outline-none transition-colors placeholder:text-[var(--deck-faint, #7e879c)] focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)]"
            placeholder="Min. 8 characters"
           id="password"/>
          <button
            type="button"
            onClick={() => setShowPwd(!showPwd)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)] transition-colors"
          >
            {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="confirm" className="block text-xs font-medium text-[var(--deck-soft, #8890a3)] mb-1.5">Confirm New Password</label>
        <input
          type={showPwd ? "text" : "password"}
          name="confirm"
          required
          autoComplete="new-password"
          className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-bg, #050710)] px-3 py-2.5 text-sm text-[var(--deck-text, #edeff3)] outline-none transition-colors placeholder:text-[var(--deck-faint, #7e879c)] focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)]"
          placeholder="Repeat password"
         id="confirm"/>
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
        <Lock className="h-3.5 w-3.5" />
        {isPending ? "Saving…" : "Set new password"}
      </button>
    </form>
  )
}

export default function ResetPasswordPage() {
  return (
    <div data-theme="atlas-core" className="min-h-screen flex items-center justify-center bg-[var(--deck-bg, #050710)] px-4">
      <div className="w-full max-w-sm">
        {/* Logo — same static universe mark as sign-in; no portfolio badge pre-login */}
        <div className="flex flex-col items-center mb-8">
          <AtlasCoreMark className="mb-4 h-16 w-16" />
          <h1 className="text-xl font-semibold tracking-tight text-[var(--deck-text, #edeff3)]">Set new password</h1>
          <p className="text-xs text-[var(--deck-soft, #8890a3)] mt-1">Choose a strong password for your account</p>
        </div>

        <div className="rounded-[14px] card-lux p-6">
          <Suspense fallback={<div className="text-xs text-[var(--deck-soft, #8890a3)]">Loading…</div>}>
            <ResetPasswordForm />
          </Suspense>
        </div>

        <div className="flex justify-center mt-5">
          <Link href="/login" className="text-xs text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)] transition-colors">
            Back to sign in
          </Link>
        </div>
      </div>
    </div>
  )
}
