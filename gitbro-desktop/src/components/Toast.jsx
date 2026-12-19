import React from 'react'
import { AlertCircle, CheckCircle2, X } from 'lucide-react'

export default function Toast({ message, kind = 'success', onDismiss }) {
  if (!message) return null
  const isError = kind === 'error'

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`fixed bottom-5 right-5 z-[100] flex max-w-md items-start gap-3 rounded-lg border px-4 py-3 shadow-md ${
        isError
          ? 'border-red-800 bg-red-700 text-white'
          : 'border-neutral-800 bg-neutral-950 text-white'
      }`}
    >
      {isError ? (
        <AlertCircle size={17} className="mt-0.5 shrink-0 text-red-200" />
      ) : (
        <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-green-400" />
      )}
      <span className="flex-1 text-xs font-medium leading-relaxed whitespace-pre-line">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="shrink-0 rounded p-0.5 text-neutral-300 hover:bg-white/10 hover:text-white"
      >
        <X size={14} />
      </button>
    </div>
  )
}
