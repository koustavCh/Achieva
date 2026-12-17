import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  Inbox as InboxIcon,
  MailOpen,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  Send,
} from 'lucide-react'
import { pauseAdvice } from './MailReview'
import { Modal, useWorkspace } from './workspace'
import {
  replySubject,
  type InboxMessage,
  type InboxPage,
  type InboxReply,
  type InboxSummary,
} from './inbox-types'
import { checkSubmission, hasUnconfirmed, withReceipt, type Thread } from './inbox-thread'
import type { InboxDraft as Draft } from './types'
import './inbox.css'

const subjectOf = (message: Pick<InboxSummary, 'subject'>) =>
  message.subject.trim() || '(No subject)'
const duplicateWarning =
  'Retry unavailable. Another matching reply is on record. Check the provider log before following up.'
const changedWarning =
  'Retry unavailable. The original reply details changed or could not be verified. Check the provider log before following up.'
const comparableBody = (text: string) => text.trim().replace(/\r\n?/g, '\n')
const messagePath = (id: string) => '/api/inbox/' + encodeURIComponent(id)
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Check your connection and try again.'

function Timestamp({ value, short = false }: { value: string; short?: boolean }) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  const label = date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
  const today = date.toDateString() === new Date().toDateString()
  return (
    <time dateTime={date.toISOString()} title={label}>
      {short
        ? date.toLocaleString(
            'en-US',
            today ? { timeStyle: 'short' } : { month: 'short', day: 'numeric' },
          )
        : label}
    </time>
  )
}

export function Inbox() {
  const { view, profile } = useWorkspace()
  return view === 'instructor' && profile.role === 'instructor' ? <Mailbox /> : null
}

function Mailbox() {
  const { inboxRequest, inboxDrafts } = useWorkspace()
  const [page, setPage] = useState<InboxPage>()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [load, setLoad] = useState<{ after?: string } | null>({})
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  // Reattach drafts only after a fresh mailbox check. A conflict must discard
  // the review dialog, but keep the original request ID for uncertain replies.
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>())
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    const { signal } = controller
    const path = load.after ? '/api/inbox?after=' + encodeURIComponent(load.after) : '/api/inbox'
    setError('')
    inboxRequest<InboxPage>(path, { signal })
      .then((result) => {
        if (signal.aborted) return
        if (load.after && page?.mailbox === result.mailbox) {
          setPage((previous) => {
            if (!previous) return result
            const ids = new Set(previous.messages.map((item) => item.id))
            return {
              ...result,
              messages: [
                ...previous.messages,
                ...result.messages.filter((item) => !ids.has(item.id)),
              ],
            }
          })
        } else {
          if (inboxDrafts) {
            if (inboxDrafts.mailbox !== result.mailbox) {
              inboxDrafts.mailbox = result.mailbox
              inboxDrafts.drafts = new Map()
            }
            setDrafts(inboxDrafts.drafts)
          } else if (page && page.mailbox !== result.mailbox) setDrafts(new Map())
          setPage(result)
          setSelected((id) => (result.messages.some((item) => item.id === id) ? id : ''))
          setRefresh((value) => value + 1)
          if (list.current) list.current.scrollTop = 0
        }
      })
      .catch((reason) => {
        if (!signal.aborted) setError(errorText(reason))
      })
      .finally(() => {
        if (!signal.aborted) setLoad(null)
      })
    return () => controller.abort()
  }, [load, inboxRequest, inboxDrafts])

  function updateSummary(id: string, thread?: Thread) {
    setPage(
      (previous) =>
        previous && {
          ...previous,
          messages: previous.messages.map((item) => {
            if (item.id !== id) return item
            if (!thread) return { ...item, read: true }
            return {
              ...item,
              read: item.read || thread.read,
              replied: item.replied || thread.replies.length > 0,
              pending: hasUnconfirmed(thread),
            }
          }),
        },
    )
  }

  function editDraft(draft?: Draft) {
    if (!selected || !page || (inboxDrafts && inboxDrafts.mailbox !== page.mailbox)) return
    const next = new Map(inboxDrafts?.drafts ?? drafts)
    if (draft) next.set(selected, draft)
    else next.delete(selected)
    if (inboxDrafts) inboxDrafts.drafts = next
    setDrafts(next)
  }

  const messages = page?.messages ?? []
  const term = query.trim().toLowerCase()
  const matches = messages.filter((item) =>
    [item.from, item.fromAddress, subjectOf(item)].some((field) =>
      field.toLowerCase().includes(term),
    ),
  )
  const active = matches.find((item) => item.id === selected)
  const unread = messages.filter((item) => !item.read).length

  return (
    <section className="panel acInbox" aria-label="Instructor inbox">
      <header className="ibHeader">
        <div>
          <h2>Inbox</h2>
          {page && <p>{page.mailbox}</p>}
        </div>
        <button className="btn" disabled={!!load} onClick={() => setLoad({})}>
          <RefreshCw size={16} aria-hidden />
          {load && !load.after ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      {error && (
        <p className="ibError" role="alert">
          {error}
        </p>
      )}
      {!page ? (
        !error && (
          <div className="ibEmpty" role="status">
            Loading inbox…
          </div>
        )
      ) : messages.length === 0 && !page.next ? (
        <div className="ibEmpty" role="status">
          <InboxIcon size={28} aria-hidden />
          <h3>No messages yet</h3>
          <p>Refresh to check for new email at {page.mailbox}.</p>
        </div>
      ) : (
        <div className={'ibSplit' + (active ? ' ibOpen' : '')}>
          <div className="ibList">
            <div className="ibTools">
              <label>
                <Search size={17} aria-hidden />
                <input
                  ref={search}
                  type="search"
                  aria-label="Search loaded messages by sender or subject"
                  placeholder="Search sender or subject"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setSelected('')
                  }}
                />
              </label>
              <p role="status">
                {term ? matches.length + ' of ' : ''}
                {messages.length}{' '}
                {page.next ? 'loaded' : messages.length === 1 ? 'message' : 'messages'}
                {!term && ' · ' + unread + ' unread'}
              </p>
            </div>
            <div className="ibRows" ref={list}>
              {matches.map((item) => (
                <button
                  className="ibRow"
                  key={item.id}
                  aria-current={active?.id === item.id ? 'true' : undefined}
                  onClick={() => setSelected(item.id)}
                >
                  <span className="ibRowTop">
                    {!item.read && <span className="ibUnread" role="img" aria-label="Unread" />}
                    <strong title={item.fromAddress}>
                      <bdi>{item.from || item.fromAddress || 'Unknown sender'}</bdi>
                    </strong>
                    <Timestamp value={item.receivedAt} short />
                  </span>
                  <span className="ibSubject">
                    <bdi>{subjectOf(item)}</bdi>
                  </span>
                  {(item.attachmentCount > 0 ||
                    item.replied ||
                    item.pending ||
                    drafts.has(item.id)) && (
                    <span className="ibFlags">
                      {drafts.has(item.id) && <strong>Draft</strong>}
                      {item.pending && <strong>Send unconfirmed</strong>}
                      {item.replied && (
                        <span>
                          <Reply size={14} aria-hidden />
                          Replied
                        </span>
                      )}
                      {item.attachmentCount > 0 && (
                        <span>
                          <Paperclip size={13} aria-hidden />
                          {item.attachmentCount} {item.attachmentCount === 1 ? 'file' : 'files'}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              ))}
              {!matches.length && (
                <div className="ibEmpty">
                  <p>No matches in the loaded messages.</p>
                  <button
                    className="textLink"
                    onClick={() => {
                      setQuery('')
                      search.current?.focus()
                    }}
                  >
                    Clear search
                  </button>
                </div>
              )}
              {page.next && (
                <button
                  className="textLink ibOlder"
                  disabled={!!load}
                  onClick={() => setLoad({ after: page.next! })}
                >
                  {load?.after ? 'Loading…' : 'Load older messages'}
                </button>
              )}
            </div>
          </div>
          {active ? (
            <Reader
              key={active.id + '/' + refresh}
              item={active}
              mailbox={page.mailbox}
              refreshing={!!load && !load.after}
              back={() => {
                setSelected('')
                requestAnimationFrame(() => search.current?.focus())
              }}
              updateSummary={updateSummary}
              draft={drafts.get(active.id)}
              editDraft={editDraft}
            />
          ) : (
            <div className="ibPlaceholder ibEmpty">
              <MailOpen size={28} aria-hidden />
              <h3>Select a message</h3>
              <p>Read and reply without leaving Achieva.</p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function Reader({
  item,
  mailbox,
  refreshing,
  back,
  updateSummary,
  draft,
  editDraft,
}: {
  item: InboxSummary
  mailbox: string
  refreshing: boolean
  back: () => void
  updateSummary: (id: string, thread?: Thread) => void
  draft?: Draft
  editDraft: (draft?: Draft) => void
}) {
  const { inboxRequest } = useWorkspace()
  const [message, setMessage] = useState<Thread>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [readError, setReadError] = useState(false)
  const [sent, setSent] = useState(false)
  const pane = useRef<HTMLElement>(null)
  const receipt = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (sent) receipt.current?.scrollIntoView({ block: 'nearest' })
  }, [sent])
  const path = messagePath(item.id)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setReadError(false)
    pane.current?.focus({ preventScroll: true })
    if (pane.current && pane.current.getBoundingClientRect().top < 0)
      pane.current.scrollIntoView({ block: 'start' })
    async function read() {
      try {
        const detail = await inboxRequest<InboxMessage>(path, { signal })
        if (signal.aborted) return
        if (detail.id !== item.id) throw Error('Message unavailable. Refresh your inbox.')
        setMessage(detail)
        updateSummary(detail.id, detail)
        // A previous request may have been accepted even if the browser lost its response.
        if (
          draft?.attempt &&
          detail.replies.some((reply) => reply.requestId === draft.attempt?.requestId)
        ) {
          if (draft.text.trim() === draft.attempt.body) editDraft()
          else editDraft({ text: draft.text })
          setSent(true)
        }
        if (!detail.read) {
          try {
            await inboxRequest(path + '/read', { body: {}, signal })
            // A delayed read marker must never overwrite a newer reply status.
            if (!signal.aborted) updateSummary(detail.id)
          } catch {
            if (!signal.aborted) setReadError(true)
            return
          }
        }
      } catch (reason) {
        if (!signal.aborted) setError(errorText(reason))
      }
    }
    void read()
    return () => controller.abort()
  }, [path, retry, inboxRequest])

  return (
    <article ref={pane} className="ibReader" tabIndex={-1} aria-label="Message" inert={refreshing}>
      <button className="textLink ibBack" onClick={back}>
        <ArrowLeft size={16} aria-hidden />
        Back to inbox
      </button>
      {error ? (
        <div className="ibEmpty">
          <p role="alert">{error}</p>
          <button className="btn" onClick={() => setRetry(retry + 1)}>
            Try again
          </button>
        </div>
      ) : !message ? (
        <p role="status">Opening message…</p>
      ) : (
        <>
          <h3>
            <bdi>{subjectOf(message)}</bdi>
          </h3>
          <div className="ibMeta">
            <div>
              <strong>
                <bdi>{message.from || message.fromAddress || 'Unknown sender'}</bdi>
              </strong>
              {message.fromAddress && message.fromAddress !== message.from && (
                <p>
                  <bdi>{message.fromAddress}</bdi>
                </p>
              )}
            </div>
            <Timestamp value={message.receivedAt} />
          </div>
          {readError && <p role="status">Couldn’t mark as read. Refresh to try again.</p>}
          <div className="ibBody" dir="auto">
            {message.text || 'No text to display.'}
          </div>
          {message.truncated && <p role="note">Only part of this message is shown.</p>}
          {message.attachments.length > 0 && (
            <div className="ibAttachments">
              <strong>Attachments · Details only</strong>
              {message.attachmentCount > message.attachments.length && (
                <p>
                  Showing the first {message.attachments.length} of {message.attachmentCount} files.
                </p>
              )}
              {message.attachments.map((file, index) => (
                <p key={index}>
                  <Paperclip size={14} aria-hidden />
                  <bdi>{file.name || 'Unnamed file'}</bdi>
                  {file.size !== null && ' (' + file.size.toLocaleString() + ' bytes)'}
                </p>
              ))}
            </div>
          )}
          {message.replies.map((reply) => (
            <div className="ibReply" key={reply.requestId}>
              <div className="ibMeta">
                <strong>
                  You replied to <bdi>{reply.to}</bdi>
                </strong>
                <Timestamp value={reply.sentAt} />
              </div>
              <div className="ibBody" dir="auto">
                {reply.body}
              </div>
            </div>
          ))}
          {hasUnconfirmed(message) && (
            <div aria-label="Unconfirmed replies" role="region">
              {message.pending.map((item) => (
                <section className="ibReply ibWarning" key={item.requestId}>
                  <div className="ibMeta">
                    <strong>
                      Send unconfirmed · <bdi>{item.to}</bdi>
                    </strong>
                    <Timestamp value={item.createdAt} />
                  </div>
                  <div className="ibBody" dir="auto">
                    {item.body}
                  </div>
                  {item.retryBlocked ? (
                    <p>{duplicateWarning}</p>
                  ) : item.payloadChanged ? (
                    <p>{changedWarning}</p>
                  ) : Date.now() >= Date.parse(item.retryUntil) || item.to !== message.replyTo ? (
                    <p>Retry unavailable. Check the provider log before following up.</p>
                  ) : (
                    <>
                      <p>
                        Retry this exact reply before <Timestamp value={item.retryUntil} /> to reuse
                        the original send request.
                      </p>
                      {draft && draft.text.trim() !== item.body ? (
                        <p>Finish or cancel your current draft to reopen this reply.</p>
                      ) : (
                        <button
                          className="btn"
                          onClick={() => {
                            setSent(false)
                            editDraft({
                              text: item.body,
                              attempt: { requestId: item.requestId, body: item.body, to: item.to },
                            })
                            requestAnimationFrame(() =>
                              pane.current?.querySelector('textarea')?.focus(),
                            )
                          }}
                        >
                          Reopen reply
                        </button>
                      )}
                    </>
                  )}
                </section>
              ))}
              {!!message.unchecked?.length && (
                <p className="ibWarning" role="alert">
                  Send unconfirmed. Refresh the inbox and check the provider log before following
                  up.
                </p>
              )}
            </div>
          )}
          {sent && (
            <p ref={receipt} className="ibSuccess" role="status">
              <CheckCircle2 size={17} aria-hidden />
              Reply accepted for delivery.
            </p>
          )}
          {message.replyTo ? (
            <Composer
              mailbox={mailbox}
              message={message}
              to={message.replyTo}
              draft={draft}
              editDraft={(value) => {
                setSent(false)
                editDraft(value)
              }}
              onResult={(thread, accepted) => {
                setMessage(thread)
                updateSummary(thread.id, thread)
                if (accepted) {
                  editDraft()
                  setSent(true)
                }
              }}
            />
          ) : (
            <p role="status">There’s no single valid address to reply to.</p>
          )}
        </>
      )}
    </article>
  )
}

function Composer({
  mailbox,
  message,
  to,
  draft,
  editDraft,
  onResult,
}: {
  mailbox: string
  message: Thread
  to: string
  draft?: Draft
  editDraft: (draft?: Draft) => void
  onResult: (thread: Thread, accepted: boolean) => void
}) {
  const { inboxRequest, busy, providerHold } = useWorkspace()
  const [review, setReview] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const body = draft?.text.trim() ?? ''
  const original = message.pending.find((item) => item.to === to && item.body === body)
  const blocked = message.pending.find(
    (item) =>
      (item.retryBlocked || item.payloadChanged) &&
      item.to.toLowerCase() === to.toLowerCase() &&
      comparableBody(item.body) === comparableBody(body),
  )
  const destination = (
    <div className="ibRecipient">
      <p>
        Reply to{' '}
        <strong>
          <bdi>{to}</bdi>
        </strong>
      </p>
      {to.toLowerCase() !== message.fromAddress.toLowerCase() && (
        <p className="ibWarning">
          The reply address differs from the sender <bdi>{message.fromAddress || '(unknown)'}</bdi>.
          Check it carefully.
        </p>
      )}
    </div>
  )

  function close() {
    if (pending.current) return
    setReview(false)
    requestAnimationFrame(() => editor.current?.focus())
  }

  function reviewReply() {
    if (!draft || !body || busy) return
    // Reuse the reviewed request for retries, even if a response was lost.
    if (blocked) {
      setError(blocked.retryBlocked ? duplicateWarning : changedWarning)
      return
    }
    if (original && Date.now() >= Date.parse(original.retryUntil)) {
      setError('The retry period has ended. Check the provider log before following up.')
      return
    }
    if (
      draft.attempt?.body !== body ||
      draft.attempt.to !== to ||
      (original && draft.attempt.requestId !== original.requestId)
    ) {
      editDraft({
        text: draft.text,
        attempt: { body, to, requestId: original?.requestId ?? crypto.randomUUID() },
      })
    }
    setError('')
    setReview(true)
  }

  async function send() {
    if (!draft?.attempt || !body || !review || blocked || pending.current || busy || providerHold) return
    if (draft.attempt.body !== body || draft.attempt.to !== to) return
    if (original && original.requestId !== draft.attempt.requestId) {
      setReview(false)
      setError('A matching attempt appeared in this thread. Review the original reply before retrying.')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setSending(true)
    setError('')
    try {
      const result = await inboxRequest<InboxReply>(messagePath(message.id) + '/reply', {
        body: draft.attempt,
        signal: controller.signal,
      })
      if (!controller.signal.aborted) {
        setReview(false)
        onResult(withReceipt(message, result), true)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      // The server may have reserved or accepted this exact reply. Read once,
      // without resubmitting, before the review can be edited or cancelled.
      const attempt = draft.attempt
      const thread = await checkSubmission(message, attempt.requestId, () =>
        inboxRequest<InboxMessage>(messagePath(message.id), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        }),
      )
      if (controller.signal.aborted) return
      const accepted = thread.replies.some(
        (r) => r.requestId === attempt.requestId && r.to === attempt.to && r.body === attempt.body,
      )
      // A second tab may already have reserved the same text under a different ID.
      // Return to the draft so that review explicitly binds the original request.
      const differentAttempt = thread.pending.some(
        (r) => r.to === attempt.to && r.body === attempt.body && r.requestId !== attempt.requestId,
      )
      if (
        accepted ||
        differentAttempt ||
        thread.replyTo !== to ||
        thread.pending.some(
          (r) => (r.retryBlocked || r.payloadChanged) && r.requestId === attempt.requestId,
        )
      )
        setReview(false)
      if (!accepted)
        setError(
          differentAttempt
            ? 'A matching attempt appeared in this thread. Review the original reply before retrying.'
            : errorText(reason),
        )
      onResult(thread, accepted)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setSending(false)
    }
  }

  if (!draft)
    return (
      <button
        className="btn primary"
        onClick={() => {
          editDraft({ text: '' })
          requestAnimationFrame(() => editor.current?.focus())
        }}
      >
        <Reply size={16} aria-hidden />
        Reply
      </button>
    )

  return (
    <div className="ibCompose">
      {destination}
      {!review && error && (
        <p className="ibError" role="alert">
          {error}
        </p>
      )}
      <textarea
        ref={editor}
        value={draft.text}
        aria-label="Your reply"
        placeholder="Write a reply…"
        maxLength={5000}
        rows={5}
        onChange={(event) => {
          setError('')
          editDraft({ ...draft, text: event.target.value })
        }}
      />
      <div className="ibActions">
        <small>{draft.text.length.toLocaleString()} / 5,000</small>
        <button
          className="btn"
          onClick={() => {
            setError('')
            editDraft()
          }}
        >
          Cancel
        </button>
        <button className="btn primary" disabled={!body || busy} onClick={reviewReply}>
          Review reply
        </button>
      </div>
      {review && (
        <Modal title="Review reply" onClose={close} wide>
          <div className="ibReview" aria-busy={sending}>
            <p>
              From <strong>{mailbox}</strong>
            </p>
            {destination}
            <div className="ibReviewText">
              <strong>
                <bdi>{replySubject(subjectOf(message))}</bdi>
              </strong>
              <div className="ibBody" dir="auto">
                {body}
              </div>
            </div>
            {original ? (
              <p className="ibWarning">
                This retry uses the original request to prevent a duplicate. It can send a real
                email even in Preview mode.
              </p>
            ) : (
              <p>This sends one real email, even when risk reminders are in preview mode.</p>
            )}
            {error && (
              <p className="ibError" role="alert">
                {error}
              </p>
            )}
            {providerHold && <p role="status">{pauseAdvice(providerHold)}</p>}
            <div className="ibActions">
              <button className="btn" data-initial-focus disabled={sending} onClick={close}>
                Edit reply
              </button>
              <button className="btn primary" disabled={sending || busy || !!providerHold} onClick={send}>
                <Send size={16} aria-hidden />
                {sending ? 'Sending…' : original ? 'Retry reply' : 'Send reply'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
