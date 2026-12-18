import { useEffect, useId, useRef, useState } from 'react'
import { boundedRequest } from './bounded-request'
import { postHeaders, profileHeaders, storedProfile } from './profile-client'
import { useWorkspace } from './workspace'

type Props = { version: number; disabled: boolean; onPending?: (pending: boolean) => void }

const changed = 'Your workspace changed. Reload and review your records before starting a new reset.'
const uncertain = 'Reset could not be confirmed. Reload and check your records before trying again.'
const signIn = 'Please sign in again as Instructor before resetting your testing records.'

export function TeamReset({ version, disabled, onPending }: Props) {
  const { profile, view } = useWorkspace()
  const [review, setReview] = useState<{ version: number; token: string }>()
  const [phrase, setPhrase] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const panelId = useId()
  const warningId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const lock = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  if (profile.role !== 'instructor' || view !== 'instructor') return null
  const problem = error || (review && review.version !== version ? changed : '')
  const canReset = !disabled && !pending && !problem && phrase === 'RESET'

  async function reset() {
    if (!review || !canReset || lock.current) return
    if (!review.token || storedProfile() !== review.token) return setError(signIn)
    lock.current = true
    setPending(true)
    onPending?.(true)
    try {
      // Submit the reviewed revision. A newer revision always needs fresh consent.
      const { res, body } = await boundedRequest('/api/team/reset', {
        method: 'POST',
        headers: { ...postHeaders, ...profileHeaders(review.token) },
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({ version: review.version, confirm: phrase }),
      })
      if (!active.current) return
      if (review.token !== storedProfile()) return setError(signIn)
      if (res.status === 200 && body?.ok === true) {
        window.location.reload()
        return
      }
      if (res.status === 401 || res.status === 403) setError(signIn)
      else if (res.status === 409) setError(changed)
      else setError(uncertain)
    } catch {
      if (active.current) setError(uncertain)
    } finally {
      if (active.current) {
        setPhrase('')
        setPending(false)
        onPending?.(false)
      }
      lock.current = false
    }
  }

  return (
    <section aria-label="Testing records">
      <button
        type="button"
        className="btn"
        ref={trigger}
        aria-expanded={!!review}
        aria-controls={panelId}
        disabled={disabled || pending}
        onClick={() => {
          if (lock.current) return
          setError('')
          setPhrase('')
          setReview(review ? undefined : { version, token: storedProfile() })
        }}
      >
        Reset testing records
      </button>
      <div id={panelId} hidden={!review} aria-busy={pending}>
        {review && (
          <>
            <p id={warningId}>
              This permanently replaces the roster, courses, grades, plans, alerts and reminder
              history for both profiles in your testing workspace. Email consent and delivery
              turn off. Your inbox stays intact and sent emails cannot be recalled. Close other
              testing tabs first to avoid saving outdated drafts.
            </p>
            <label className="field">
              Type RESET to confirm
              <input
                autoFocus
                autoComplete="off"
                spellCheck={false}
                aria-describedby={warningId}
                value={phrase}
                disabled={disabled || pending || !!problem}
                onChange={(event) => setPhrase(event.target.value)}
              />
            </label>
            <div className={problem ? 'insError' : undefined} role="alert">{problem}</div>
            <div className="actions">
              <button
                type="button"
                className="btn"
                disabled={pending}
                onClick={() => {
                  if (lock.current) return
                  setReview(undefined)
                  setPhrase('')
                  setError('')
                  trigger.current?.focus()
                }}
              >
                Cancel
              </button>
              <button type="button" className="btn danger" disabled={!canReset} onClick={reset}>
                {pending ? 'Resetting…' : 'Confirm reset'}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
