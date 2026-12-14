import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { Workspace } from './types'
export const Context = createContext<Workspace | null>(null)
export function useWorkspace() {
  const w = useContext(Context)
  if (!w) throw Error('Workspace is unavailable')
  return w
}

export function workspaceSearchKey(event: KeyboardEvent) {
  return (
    (event.metaKey || event.ctrlKey) && event.key === 'k' && !document.querySelector('dialog[open]')
  )
}

// The trigger and its dropdown share a container. Keep focus moving naturally
// on Tab, but give Escape and the search dialog a stable place to return to.
export function useMenuDismissal(open: boolean, dismiss: () => void) {
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!trigger.current?.parentElement?.contains(event.target as Node)) dismiss()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && !workspaceSearchKey(event)) return
      trigger.current?.focus({ preventScroll: true })
      dismiss()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open, dismiss])
  return trigger
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
  refreshSafe = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
  refreshSafe?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const label = useId()
  // A pending save may close its own dialog. Keep that editor mounted and
  // read-only until it resolves so it cannot close a subsequent draft.
  const busy = useContext(Context)?.busy ?? false
  useEffect(() => {
    const current = dialog.current!,
      overflow = document.body.style.overflow
    current.showModal()
    // The initial field only becomes focusable once the native dialog is open.
    current.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true })
    document.body.style.overflow = 'hidden'
    return () => {
      current.close()
      document.body.style.overflow = overflow
    }
  }, [])
  return createPortal(
    <dialog
      aria-labelledby={label}
      aria-busy={busy}
      data-refresh-safe={refreshSafe ? '' : undefined}
      ref={dialog}
      className={'acModal' + (wide ? ' wideModal' : '')}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(e) => {
        if (!busy && e.target === dialog.current) {
          const r = dialog.current.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose()
        }
      }}
    >
      <div className="modalTop">
        <h2 id={label}>{title}</h2>
        {busy && (
          <span className="modalSaving" role="status">
            Saving…
          </span>
        )}
        <button
          type="button"
          aria-label="Close"
          className="iconBtn"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </div>
      <div className="modalInside" inert={busy}>
        {children}
        <div className="dialogError" role="alert" />
      </div>
    </dialog>,
    document.body,
  )
}
