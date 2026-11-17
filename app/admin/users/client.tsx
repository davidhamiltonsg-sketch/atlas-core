"use client"

import { useState, useTransition } from "react"
import { Users, Plus, Trash2, Check, AlertCircle, Loader2, ShieldCheck, User, RefreshCw } from "lucide-react"
import { createUserAction, deleteUserAction } from "./actions"

interface UserRow {
  id: string
  email: string
  name: string
  role: string
  createdAt: string
  holdingCount: number
}

interface AdminUsersClientProps {
  users: UserRow[]
  currentUserId: string
}

export function AdminUsersClient({ users: initialUsers, currentUserId }: AdminUsersClientProps) {
  const [users, setUsers] = useState(initialUsers)
  const [showForm, setShowForm] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSuccess, setFormSuccess] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [provisionState, setProvisionState] = useState<"idle" | "pending" | "ok" | "err">("idle")
  const [provisionMsg, setProvisionMsg] = useState<string | null>(null)

  async function handleProvisionSbr() {
    if (!confirm("Refresh Dami's SBR account configuration? Existing holdings and contribution settings will be preserved; the login secret is refreshed from dami_key.")) return
    setProvisionState("pending")
    setProvisionMsg(null)
    try {
      const res = await fetch("/api/admin/provision-dami", { method: "POST" })
      const data = await res.json()
      if (!res.ok || !data.ok) {
        setProvisionState("err")
        setProvisionMsg(data.error ?? "Provision failed")
      } else {
        setProvisionState("ok")
        setProvisionMsg(`Done — ${data.holdings} holdings created for ${data.email}`)
        setTimeout(() => { setProvisionState("idle"); setProvisionMsg(null); window.location.reload() }, 3000)
      }
    } catch {
      setProvisionState("err")
      setProvisionMsg("Network error — check console")
    }
  }

  function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFormError(null)
    const formData = new FormData(e.currentTarget)
    const form = e.currentTarget

    startTransition(async () => {
      const result = await createUserAction(formData)
      if (result.error) {
        setFormError(result.error)
      } else {
        setFormSuccess(true)
        form.reset()
        setTimeout(() => {
          setFormSuccess(false)
          setShowForm(false)
          window.location.reload()
        }, 1200)
      }
    })
  }

  function handleDelete(userId: string) {
    if (!confirm("Are you sure you want to delete this user and all their portfolio data?")) return
    setDeletingId(userId)
    startTransition(async () => {
      await deleteUserAction(userId)
      setUsers((prev) => prev.filter((u) => u.id !== userId))
      setDeletingId(null)
    })
  }

  return (
    <div className="space-y-5">
      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="rounded-[14px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-4">
          <p className="text-xs text-[var(--deck-soft, #8890a3)]">Total Users</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--deck-text, #edeff3)]">{users.length}</p>
        </div>
        <div className="rounded-[14px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-4">
          <p className="text-xs text-[var(--deck-soft, #8890a3)]">Admin Users</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--deck-text, #edeff3)]">{users.filter((u) => u.role === "admin").length}</p>
        </div>
        <div className="rounded-[14px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-4">
          <p className="text-xs text-[var(--deck-soft, #8890a3)]">Standard Users</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--deck-text, #edeff3)]">{users.filter((u) => u.role !== "admin").length}</p>
        </div>
      </div>

      {/* User list */}
      <div className="rounded-[14px] card-lux overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--deck-line, #1d2536)]">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--deck-soft, #8890a3)]" />
            <h2 className="text-sm font-semibold">Users</h2>
          </div>
          <button
            onClick={() => setShowForm(!showForm)}
            className="btn-brand flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            New User
          </button>
        </div>

        {/* Create form */}
        {showForm && (
          <form onSubmit={handleCreate} className="p-5 border-b border-[var(--deck-line, #1d2536)] bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_5%,var(--deck-surface))]">
            <p className="text-xs font-semibold mb-4">Create New User</p>
            <div className="grid sm:grid-cols-2 gap-3 mb-3">
              <div>
                <label htmlFor="name" className="block text-[11px] font-medium text-[var(--deck-soft, #8890a3)] mb-1">Full Name</label>
                <input
                  name="name"
                  required
                  className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-3 py-2 text-sm outline-none focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)] transition-colors"
                  placeholder="Jane Smith"
                 id="name"/>
              </div>
              <div>
                <label htmlFor="email" className="block text-[11px] font-medium text-[var(--deck-soft, #8890a3)] mb-1">Email</label>
                <input
                  name="email"
                  type="email"
                  required
                  className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-3 py-2 text-sm outline-none focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)] transition-colors"
                  placeholder="jane@example.com"
                 id="email"/>
              </div>
              <div>
                <label htmlFor="password" className="block text-[11px] font-medium text-[var(--deck-soft, #8890a3)] mb-1">Password</label>
                <input
                  name="password"
                  type="password"
                  required
                  minLength={8}
                  className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-3 py-2 text-sm outline-none focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)] transition-colors"
                  placeholder="Min. 8 characters"
                 id="password"/>
              </div>
              <div>
                <label htmlFor="role" className="block text-[11px] font-medium text-[var(--deck-soft, #8890a3)] mb-1">Role</label>
                <select
                  name="role"
                  className="w-full min-h-11 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] px-3 py-2 text-sm outline-none focus:border-[var(--deck-accent, #a897ff)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--deck-accent, #a897ff)_35%,transparent)] transition-colors"
                 id="role">
                  <option value="user">Standard User</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>

            {formError && (
              <div className="flex items-center gap-2 rounded-[10px] border border-[#EFC5C1] border-l-2 border-l-[#B3261E] bg-[#FCECEA] px-3 py-2 mb-3 text-xs text-[#B3261E]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {formError}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isPending || formSuccess}
                className="btn-brand flex min-h-11 items-center gap-1.5 rounded-[10px] disabled:opacity-60 px-4 text-xs font-semibold"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : formSuccess ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {formSuccess ? "Created!" : "Create User"}
              </button>
              <button
                type="button"
                onClick={() => { setShowForm(false); setFormError(null) }}
                className="text-xs text-[var(--deck-soft, #8890a3)] hover:text-[var(--deck-text, #edeff3)] transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* User rows */}
        <div className="divide-y divide-[var(--deck-line, #1d2536)]">
          {users.map((u) => (
            <div key={u.id} className="flex items-center justify-between px-5 py-4 hover:bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_4%,var(--deck-surface))] transition-colors">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${u.role === "admin" ? "bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_10%,var(--deck-surface))]" : "bg-[var(--deck-rail, #0a0e1a)]"}`}>
                  {u.role === "admin"
                    ? <ShieldCheck className="h-4 w-4 text-[var(--deck-accent, #a897ff)]" />
                    : <User className="h-4 w-4 text-[var(--deck-soft, #8890a3)]" />
                  }
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium truncate">{u.name}</p>
                    {u.id === currentUserId && (
                      <span className="text-[11px] bg-[color-mix(in_srgb,var(--deck-accent, #a897ff)_10%,var(--deck-surface))] text-[var(--deck-accent, #a897ff)] px-1.5 py-0.5 rounded-full font-medium">you</span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--deck-soft, #8890a3)] truncate">{u.email}</p>
                </div>
              </div>

              <div className="flex items-center gap-4 shrink-0 ml-4">
                <div className="hidden sm:block text-right">
                  <p className="text-xs font-medium capitalize">{u.role}</p>
                  <p className="text-[11px] text-[var(--deck-soft, #8890a3)]">{u.holdingCount} holdings</p>
                </div>
                <div className="hidden sm:block text-right">
                  <p className="text-[11px] text-[var(--deck-soft, #8890a3)]">
                    {new Date(u.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                  </p>
                </div>
                {u.id !== currentUserId && (
                  <button
                    onClick={() => handleDelete(u.id)}
                    disabled={deletingId === u.id}
                    className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[var(--deck-soft, #8890a3)] hover:text-[#B3261E] hover:bg-[#FCECEA] transition-colors disabled:opacity-50"
                    title="Delete user"
                  >
                    {deletingId === u.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-[14px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-4">
        <p className="text-xs text-[var(--deck-soft, #8890a3)] leading-relaxed">
          <span className="font-semibold text-[var(--deck-text, #edeff3)]">New users</span> are created with the same portfolio structure (ETF holdings) as the admin account, with zero positions. Each user independently updates their own portfolio values and has isolated data. Admin users can access this management page.
        </p>
      </div>

      {/* SBR re-provision */}
      <div className="rounded-[14px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] p-4 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold mb-0.5">Silicon Brick Road — Re-provision Dami</p>
          <p className="text-xs text-[var(--deck-soft, #8890a3)] leading-relaxed">
            Preserves Dami&apos;s existing holdings and editable contribution settings, ensures VWRA / EQAC / SMH / Bitcoin / DBMFE are configured, and refreshes the password from the <code className="text-[11px] bg-[var(--deck-rail, #0a0e1a)] px-1 py-0.5 rounded">dami_key</code> environment variable.
          </p>
          {provisionMsg && (
            <p className={`mt-2 text-xs font-medium ${provisionState === "ok" ? "text-[#1F7A4D]" : "text-[#B3261E]"}`}>
              {provisionMsg}
            </p>
          )}
        </div>
        <button
          onClick={handleProvisionSbr}
          disabled={provisionState === "pending" || provisionState === "ok"}
          className="shrink-0 flex min-h-11 items-center gap-1.5 rounded-[10px] border border-[var(--deck-line, #1d2536)] bg-[var(--deck-surface,#0d111c)] hover:border-[var(--deck-accent, #a897ff)] hover:text-[var(--deck-accent, #a897ff)] text-[var(--deck-soft, #8890a3)] px-3 text-xs font-semibold transition-colors disabled:opacity-50"
        >
          {provisionState === "pending" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : provisionState === "ok" ? <Check className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {provisionState === "ok" ? "Done" : "Re-provision SBR"}
        </button>
      </div>
    </div>
  )
}
