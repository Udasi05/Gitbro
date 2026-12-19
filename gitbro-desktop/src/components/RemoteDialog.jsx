import React, { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export default function RemoteDialog({
  open,
  remoteName,
  remoteUrl,
  onRemoteNameChange,
  onRemoteUrlChange,
  onClose,
  onSave,
  isWorking,
}) {
  const urlInputRef = useRef(null)

  useEffect(() => {
    if (open && urlInputRef.current) {
      urlInputRef.current.focus()
    }
  }, [open])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-remote-title"
      onClick={() => {
        if (!isWorking) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg"
      >
        <div className="flex items-start justify-between border-b border-neutral-200 px-5 py-4">
          <div>
            <h2 id="add-remote-title" className="text-base font-bold text-neutral-950">
              Add Remote
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              Connect this repository to a GitBro remote server.
            </p>
          </div>
          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label htmlFor="remote-name-input" className="mb-1.5 block text-xs font-semibold text-neutral-700">
              Remote name
            </label>
            <input
              id="remote-name-input"
              type="text"
              value={remoteName}
              onChange={(e) => onRemoteNameChange(e.target.value)}
              placeholder="origin"
              className="input-field font-mono text-xs"
            />
          </div>

          <div>
            <label htmlFor="remote-url-input" className="mb-1.5 block text-xs font-semibold text-neutral-700">
              Server URL
            </label>
            <input
              id="remote-url-input"
              ref={urlInputRef}
              type="text"
              value={remoteUrl}
              onChange={(e) => onRemoteUrlChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isWorking) onSave()
              }}
              placeholder="http://192.168.1.50:3000"
              className="input-field font-mono text-xs"
            />
            <p className="mt-1.5 text-[11px] text-neutral-500">
              Use an HTTP or HTTPS URL where <code className="font-mono">gitbro webui</code> is running.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-neutral-200 bg-neutral-50 px-5 py-3.5">
          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            className="btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isWorking}
            onClick={onSave}
            className="btn-primary"
          >
            {isWorking ? 'Adding...' : 'Add Remote'}
          </button>
        </div>
      </div>
    </div>
  )
}
