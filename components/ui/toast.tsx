"use client"

import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { AlertTriangle, AlertCircle, CheckCircle, Info, X } from "lucide-react"
import { cn } from "@/lib/utils"
import type { AlertType } from "./alert"

interface ToastItem {
  id: number
  type: AlertType
  message: string
  title?: string
}

interface ToastContextValue {
  toast: (message: string, opts?: { type?: AlertType; title?: string; durationMs?: number }) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const TOAST_STYLES: Record<AlertType, string> = {
  success: "border-l-2 border-l-success",
  error: "border-l-2 border-l-danger",
  warning: "border-l-2 border-l-warning",
  info: "border-l-2 border-l-primary",
}

const TOAST_ICON_STYLES: Record<AlertType, string> = {
  success: "text-success",
  error: "text-danger",
  warning: "text-warning",
  info: "text-primary",
}

const TOAST_ICONS: Record<AlertType, React.ComponentType<{ className?: string }>> = {
  success: CheckCircle,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
}

const DEFAULT_DURATION_MS = 4000

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const toast = useCallback((message: string, opts?: { type?: AlertType; title?: string; durationMs?: number }) => {
    const id = Date.now() + Math.random()
    const type = opts?.type ?? "info"
    setToasts(prev => [...prev, { id, type, message, title: opts?.title }])
    const durationMs = opts?.durationMs ?? DEFAULT_DURATION_MS
    setTimeout(() => dismiss(id), durationMs)
  }, [dismiss])

  const value = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
        role="region"
        aria-label="Notifications"
        aria-live="polite"
      >
        {toasts.map(t => {
          const Icon = TOAST_ICONS[t.type]
          return (
            <div
              key={t.id}
              role="status"
              className={cn(
                "pointer-events-auto rounded-[14px] border border-border bg-[var(--deck-surface,#0d111c)] px-4 py-3 text-foreground shadow-[0_1px_2px_rgb(20_20_30/.05),0_12px_32px_-16px_rgb(20_20_30/.14)] flex gap-3 items-start",
                "motion-safe:animate-in motion-safe:slide-in-from-bottom-2 motion-safe:fade-in duration-200",
                TOAST_STYLES[t.type]
              )}
            >
              <Icon className={cn("h-5 w-5 shrink-0 mt-0.5", TOAST_ICON_STYLES[t.type])} />
              <div className="flex-1 min-w-0">
                {t.title && <p className="font-semibold text-sm">{t.title}</p>}
                <p className={cn("text-sm", t.title && "mt-0.5")}>{t.message}</p>
              </div>
              <button
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded min-h-11 min-w-11 flex items-center justify-center hover:bg-black/5 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error("useToast must be used within a ToastProvider")
  return ctx
}
