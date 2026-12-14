import { useEffect, useRef, useState } from 'react'
import { Inbox } from './Inbox'
import { useWorkspace } from './workspace'

export function PrivateInbox() {
  const { inboxRequest, inboxDrafts } = useWorkspace()
  const [connected, setConnected] = useState<boolean>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setConnected(undefined)
    inboxRequest<{ connected: boolean }>('/api/inbox/connection', { signal }).then(
      (result) => {
        if (signal.aborted) return
        if (!result.connected && inboxDrafts) {
          inboxDrafts.mailbox = ''
          inboxDrafts.drafts = new Map()
        }
        setConnected(result.connected)
      },
      (reason) => {
        if (!signal.aborted) setError(reason.message)
      },
    )
    return () => controller.abort()
  }, [inboxRequest, inboxDrafts, attempt])

  if (connected) return <Inbox />
  return (
    <section className="panel mailConnection">
      <h2>{connected === false ? 'Connect your inbox' : 'Inbox'}</h2>
      {error && <p role="alert">{error}</p>}
      {connected === false ? (
        <form
          autoComplete="off"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!input.current || saving) return
            const key = input.current.value.trim()
            input.current.value = ''
            setError('')
            setSaving(true)
            try {
              await inboxRequest('/api/inbox/connect', { body: { key } })
              setConnected(true)
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : 'Could not connect the inbox.')
            } finally {
              setSaving(false)
            }
          }}
        >
          <p>
            Use a separate Resend key with permission to read incoming email. Achieva encrypts it on
            the server and keeps your sending settings unchanged.
          </p>
          <label>
            Resend inbox key
            <input
              ref={input}
              type="password"
              autoComplete="off"
              required
              disabled={saving}
              maxLength={200}
            />
          </label>
          <button className="btn primary" disabled={saving}>
            {saving ? 'Connecting…' : 'Connect inbox'}
          </button>
        </form>
      ) : error ? (
        <button className="btn" onClick={() => retry((n) => n + 1)}>
          Try again
        </button>
      ) : (
        <p role="status">Opening inbox…</p>
      )}
    </section>
  )
}
