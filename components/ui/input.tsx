import { cn } from "@/lib/utils"
import type { InputHTMLAttributes, ReactNode } from "react"

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: string | boolean
  label?: ReactNode
  helper?: ReactNode
}

export function Input({
  error,
  label,
  helper,
  className,
  id,
  ...props
}: InputProps) {
  const inputId = id || props.name

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium mb-2">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={cn(
          "w-full rounded-[10px] border border-border bg-[var(--deck-surface,#0d111c)] px-3 py-2.5 text-sm min-h-11",
          "placeholder:text-muted-foreground",
          "focus:outline-none focus:ring-2 focus:ring-primary/35 focus:border-primary",
          "disabled:opacity-50 disabled:cursor-not-allowed",
          error && "border-danger focus:ring-danger/35",
          className
        )}
        {...props}
      />
      {error && typeof error === "string" && (
        <p className="mt-1 text-xs text-danger">{error}</p>
      )}
      {helper && !error && (
        <p className="mt-1 text-xs text-muted-foreground">{helper}</p>
      )}
    </div>
  )
}

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: string | boolean
  label?: ReactNode
  helper?: ReactNode
}

export function Textarea({
  error,
  label,
  helper,
  className,
  id,
  ...props
}: TextareaProps) {
  const textareaId = id || props.name

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={textareaId} className="block text-sm font-medium mb-2">
          {label}
        </label>
      )}
      <textarea
        id={textareaId}
        className={cn(
          "w-full rounded-[10px] border border-border bg-[var(--deck-surface,#0d111c)] px-3 py-2.5 text-sm min-h-11",
          "placeholder:text-muted-foreground",
          "focus:outline-none focus:ring-2 focus:ring-primary/35 focus:border-primary",
          "disabled:opacity-50 disabled:cursor-not-allowed",
          "resize-none",
          error && "border-danger focus:ring-danger/35",
          className
        )}
        {...props}
      />
      {error && typeof error === "string" && (
        <p className="mt-1 text-xs text-danger">{error}</p>
      )}
      {helper && !error && (
        <p className="mt-1 text-xs text-muted-foreground">{helper}</p>
      )}
    </div>
  )
}
