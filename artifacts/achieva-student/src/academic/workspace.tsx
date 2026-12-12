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
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const label = useId()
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
      ref={dialog}
      className={'acModal' + (wide ? ' wideModal' : '')}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) {
          const r = dialog.current.getBoundingClientRect()
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            onClose()
        }
      }}
    >
      <div className="modalTop">
        <h2 id={label}>{title}</h2>
        <button type="button" aria-label="Close" className="iconBtn" onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      <div className="modalInside">
        {children}
        <div className="dialogError" role="alert" />
      </div>
    </dialog>,
    document.body,
  )
}
