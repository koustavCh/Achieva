import {
  claimTeamSend,
  checkRecipient,
  grantMailAccess,
  requireMailAccess,
  teamMailbox,
} from './team-mail'
import { replySubject, type InboxPage, type InboxReply } from '../src/academic/inbox-types'
import { getInbound, listInbound, type InboundMessage } from './inbound'
import { connect, connectionStatus, readKey, type InboxEnv, type Mailbox } from './inbox-connection'
import { configured, senderAddress, type Provider } from './mail'
import { assertMailReady, recordMailLimit } from './mail-backoff'
import { payloadDigest } from './mail-payload'
import { bytes, type Database } from './storage'
import { object, Problem, validEmail } from './validation'
export type { InboxEnv } from './inbox-connection'

type StoredReply = {
  request_id: string
  message_id: string
  recipient: string
  body: string
  payload_digest: string | null
  created_at: number
  sent_at: number | null
  retry_blocked: number
}
const retryWindow = 23 * 3600_000
// Old imports can contain multiple keys for one reply. Use the same check
// when displaying an attempt and immediately before dispatch. Anchor the
// cutoff to the reservation so a conflict cannot age out during a retry.
const normalizedBody = (column: string) =>
  `trim(replace(replace(${column}, char(13)||char(10), char(10)), char(13), char(10)), char(9)||char(10)||' ')`
const retryConflict = `CASE WHEN r.sent_at IS NULL THEN EXISTS (
  SELECT 1 FROM inbox_replies AS other
  WHERE other.owner_id=r.owner_id AND other.mailbox=r.mailbox AND other.message_id=r.message_id
    AND other.request_id<>r.request_id AND other.recipient=r.recipient COLLATE NOCASE
    AND (other.sent_at IS NULL OR other.sent_at>r.created_at-${retryWindow})
    AND ${normalizedBody('other.body')}=${normalizedBody('r.body')}
) ELSE 0 END AS retry_blocked`
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v)
const reply = (r: StoredReply): InboxReply => ({
  requestId: r.request_id,
  to: r.recipient,
  body: r.body,
  sentAt: new Date(r.sent_at!).toISOString(),
})

async function payload(request: Request, fields: string[], limit: number) {
  if (Number(request.headers.get('content-length')) > limit)
    throw new Problem('Request too large.', 413)
  const raw = await request.text()
  if (bytes(raw) > limit) throw new Problem('Request too large.', 413)
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Problem('Invalid JSON.', 400)
  }
  if (
    !object(data) ||
    Object.keys(data).length !== fields.length ||
    fields.some((f) => !Object.hasOwn(data, f))
  )
    throw new Problem('Unexpected inbox request fields.')
  return data
}

async function list(box: Mailbox, key: string, after?: string): Promise<InboxPage> {
  const { db, owner, address } = box
  const { messages, next } = await listInbound(key, address, after, db, teamMailbox(box.env))
  const ids = messages.map((m) => m.id)
  if (ids.length) {
    // At most 25 IDs per page. Never query unrelated correspondence.
    const placeholders = ids.map(() => '?').join(',')
    const result = await db
      .prepare(
        'SELECT message_id, 0 AS status FROM inbox_reads WHERE owner_id=? AND mailbox=? AND message_id IN (' +
          placeholders +
          ') UNION SELECT message_id, CASE WHEN sent_at IS NULL THEN 2 ELSE 1 END AS status FROM inbox_replies WHERE owner_id=? AND mailbox=? AND message_id IN (' +
          placeholders +
          ')',
      )
      .bind(owner, address, ...ids, owner, address, ...ids)
      .all()
    const flags = result.results as { message_id: string; status: number }[]
    for (const message of messages) {
      message.read = flags.some((flag) => flag.message_id === message.id)
      message.replied = flags.some((flag) => flag.message_id === message.id && flag.status === 1)
      message.pending = flags.some((flag) => flag.message_id === message.id && flag.status === 2)
    }
  }
  return { mailbox: address, messages, next }
}

async function detail(box: Mailbox, key: string, id: string, env: Provider) {
  const { db, owner, address } = box
  const team = teamMailbox(env)
  const inbound = await getInbound(key, address, id, db, team)
  if (team) await grantMailAccess(team, 'opened', id)
  const { messageId, references, ...message } = inbound
  const [read, rows] = await Promise.all([
    db
      .prepare('SELECT 1 FROM inbox_reads WHERE owner_id=? AND mailbox=? AND message_id=?')
      .bind(owner, address, id)
      .first(),
    db
      .prepare(
        `SELECT request_id, recipient, body, payload_digest, created_at, sent_at, ${retryConflict}
         FROM inbox_replies AS r WHERE owner_id=? AND mailbox=? AND message_id=?
         ORDER BY COALESCE(sent_at, created_at)`,
      )
      .bind(owner, address, id)
      .all(),
  ])
  const attempts = (rows.results as StoredReply[]).filter(
    (r) => !team || r.recipient.toLowerCase() === team.recipient,
  )
  const replies = attempts.filter((r) => r.sent_at !== null).map(reply)
  const pending = await Promise.all(
    attempts.filter((r) => r.sent_at === null).map(async (r) => {
      const changed =
        !r.payload_digest ||
        inbound.replyTo !== r.recipient ||
        r.payload_digest !== (await payloadDigest(replyBody(env, inbound, r.recipient, r.body)))
      return {
        requestId: r.request_id,
        to: r.recipient,
        body: r.body,
        createdAt: new Date(r.created_at).toISOString(),
        ...(r.retry_blocked ? { retryBlocked: true } : {}),
        ...(changed ? { payloadChanged: true } : {}),
        retryUntil: new Date(r.created_at + retryWindow).toISOString(),
      }
    }),
  )
  return {
    ...message,
    read: !!read || !!attempts.length,
    replied: !!replies.length,
    replies,
    pending,
  }
}

function replyBody(env: Provider, message: InboundMessage, to: string, text: string) {
  const thread = message.messageId
    ? {
        'In-Reply-To': message.messageId,
        References: [message.references, message.messageId].filter(Boolean).join(' '),
      }
    : undefined
  return JSON.stringify({
    from: env.ALERT_FROM!.trim(),
    to: [to],
    subject: replySubject(message.subject),
    text,
    headers: thread,
  })
}

const unsafeRetry = () =>
  new Problem(
    'The original reply details changed or could not be verified. Check the provider log before following up.',
    409,
  )

async function dispatch(
  db: Database,
  env: Provider,
  body: string,
  requestId: string,
  expires: number,
  scope: string,
) {
  try {
    if (Date.now() >= expires) throw unsafeRetry()
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY!.trim(),
        'Content-Type': 'application/json',
        'User-Agent': 'Achieva/1.0',
        'Idempotency-Key': 'achieva-inbox/' + scope + requestId,
      },
      body,
    })
    if (response.ok) {
      const data = await response.json()
      if (object(data) && typeof data.id === 'string' && data.id.trim() && data.id.length <= 200)
        return data.id
    } else {
      void response.body?.cancel().catch(() => {})
      if (response.status === 429) throw await recordMailLimit(db, response)
    }
  } catch (error) {
    if (error instanceof Problem) throw error
  }
  throw new Problem(
    'Sending could not be confirmed. Retry the unchanged reply or check the provider log before composing a new one.',
    502,
  )
}

async function send(
  box: Mailbox,
  env: Provider,
  key: string,
  id: string,
  input: Record<string, unknown>,
) {
  const { body, requestId, to } = input
  if (
    !uuid(requestId) ||
    !validEmail(to) ||
    to.toLowerCase() === box.address ||
    typeof body !== 'string' ||
    !body.trim() ||
    body.length > 5000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)
  )
    throw new Problem('Check the recipient and enter a reply of up to 5,000 characters.')
  const team = teamMailbox(env)
  checkRecipient(team, to)
  const { db, owner, address } = box
  const find = async () =>
    (await db
      .prepare(
        `SELECT r.*, ${retryConflict} FROM inbox_replies AS r
         WHERE owner_id=? AND mailbox=? AND request_id=?`,
      )
      .bind(owner, address, requestId)
      .first()) as StoredReply | null
  const check = (row: StoredReply) => {
    if (row.message_id !== id || row.recipient !== to || row.body !== body.trim())
      throw new Problem(
        'This request already belongs to another reply. Open the message again.',
        409,
      )
    if (row.retry_blocked)
      throw new Problem(
        'Another matching reply is on record. Check the provider log before following up.',
        409,
      )
    if (row.sent_at === null && Date.now() - row.created_at >= retryWindow)
      throw new Problem(
        'The safe retry period ended. Check the provider log before sending any follow-up.',
        409,
      )
  }
  const existing = await find()
  if (existing) {
    check(existing)
    if (existing.sent_at !== null) return reply(existing)
    if (!existing.payload_digest) throw unsafeRetry()
  }
  // A known receipt remains readable. Hold new submissions before any
  // provider preflight or database reservation, including manual retries.
  await assertMailReady(db)
  // Re-read server-side. Client fields can confirm a destination, never set it.
  const message = await getInbound(key, address, id, db, team)
  if (!message.replyTo || message.replyTo !== to)
    throw new Problem(
      'The reply address is unavailable or has changed. Refresh and review it again.',
      existing ? 409 : 422,
    )
  // Commit to the exact bytes sent, including sender display name and thread.
  const serialized = replyBody(env, message, to, body.trim())
  const digest = await payloadDigest(serialized)
  if (existing && existing.payload_digest !== digest) throw unsafeRetry()
  // Claim this tester's hourly allowance before creating a pending reply.
  // Only a genuine provider attempt should start the 23-hour retry window.
  await assertMailReady(db)
  const { scope, release } = await claimTeamSend(env, serialized)
  let reserved: StoredReply | null
  let ready = false
  try {
    // One atomic check and insert also covers two different browser tabs
    // submitting a newly composed copy of the same reply. An unresolved attempt
    // never becomes safe to replay just because the provider's key has expired.
    if (!existing) {
      const now = Date.now()
      await db
        .prepare(
          `INSERT OR IGNORE INTO inbox_replies
          (owner_id, mailbox, request_id, message_id, recipient, body, created_at, payload_digest)
         SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (
          SELECT 1 FROM inbox_replies WHERE owner_id=? AND request_id=?
         ) AND NOT EXISTS (
          SELECT 1 FROM inbox_replies
           WHERE owner_id=? AND mailbox=? AND message_id=?
             AND recipient=? COLLATE NOCASE
             AND ${normalizedBody('body')}=?
             AND (sent_at IS NULL OR sent_at>?)
         ) AND NOT EXISTS (
           SELECT 1 FROM mail_backoff WHERE channel='resend' AND retry_after>?
         )`,
        )
        .bind(
          owner,
          address,
          requestId,
          id,
          to,
          body.trim(),
          now,
          digest,
          owner,
          requestId,
          owner,
          address,
          id,
          to,
          body.trim().replace(/\r\n?/g, '\n'),
          now - retryWindow,
          now,
        )
        .run()
    }
    reserved = await find()
    // A pause published between preflight and the atomic insert must not
    // start a new draft's retry window. Keep existing reservations intact.
    if (!reserved) await assertMailReady(db)
    if (!reserved)
      throw new Problem(
        'An identical reply is already recorded. Refresh the thread to see its status or retry the original attempt.',
        409,
      )
    // A different request may have been limited during the inbound read.
    if (reserved.sent_at === null) await assertMailReady(db)
    check(reserved)
    if (reserved.sent_at !== null) return reply(reserved)
    // One durable reservation and one provider idempotency key per reviewed
    // draft. Ambiguous failures are safe to retry inside the provider window.
    if (reserved.payload_digest !== digest) throw unsafeRetry()
    ready = true
  } finally {
    // A duplicate, concurrent receipt or other preflight refusal makes no
    // provider request. Never refund after dispatch, even on a lost receipt.
    if (!ready && release) await release()
  }
  const receipt = await dispatch(
    db,
    env,
    serialized,
    reserved.request_id,
    reserved.created_at + retryWindow,
    scope,
  )
  await db
    .prepare(
      'UPDATE inbox_replies SET sent_at=?, receipt=? WHERE owner_id=? AND mailbox=? AND request_id=? AND sent_at IS NULL',
    )
    .bind(Date.now(), receipt, owner, address, requestId)
    .run()
  const sent = await find()
  if (!sent?.sent_at) throw new Problem('Check the provider log before sending another reply.', 503)
  return reply(sent)
}

export async function inbox(
  request: Request,
  env: InboxEnv & Provider & { DB: Database },
  owner: string,
) {
  if (!env.ACHIEVA_INBOX_OWNER)
    throw new Problem('The inbox is not connected in this workspace.', 503)
  if (owner !== env.ACHIEVA_INBOX_OWNER)
    throw new Problem('This inbox is private to its owner.', 403)
  if (!configured(env))
    throw new Problem('Configure a verified Achieva sender before using the inbox.', 503)
  const team = teamMailbox(env)
  const box = { owner, address: senderAddress(env), db: env.DB, env }
  const url = new URL(request.url)
  const [, , , id, action, ...extra] = url.pathname.split('/')
  if (extra.length || (action !== undefined && !['read', 'reply'].includes(action)))
    throw new Problem('Unknown endpoint.', 404)
  if (request.method !== (action || id === 'connect' ? 'POST' : 'GET'))
    throw new Problem('Unsupported method.', 405)
  if (id === 'connection' && !action) return connectionStatus(box)
  if (id === 'connect' && !action) return connect(box, (await payload(request, ['key'], 512)).key)
  if (id !== undefined && !uuid(id)) throw new Problem('Invalid message ID.', 400)
  const key = await readKey(box)
  if (!id) return list(box, key, url.searchParams.get('after') ?? undefined)
  if (action === 'reply')
    return send(box, env, key, id, await payload(request, ['body', 'requestId', 'to'], 32_768))
  if (action === 'read') {
    await payload(request, [], 64)
    if (team) await requireMailAccess(team, 'opened', id)
    // This is only an owner-private local flag. It does not grant access to
    // content, mark anything at Resend or require a second provider read.
    await box.db
      .prepare(
        'INSERT OR IGNORE INTO inbox_reads (owner_id,mailbox,message_id,opened_at) VALUES (?,?,?,?)',
      )
      .bind(owner, box.address, id, Date.now())
      .run()
    return { ok: true }
  }
  return detail(box, key, id, env)
}
