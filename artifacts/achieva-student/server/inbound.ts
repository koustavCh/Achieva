import { grantMailAccess, requireMailAccess, type TeamMailbox } from './team-mail'
import type { InboxMessage, InboxSummary } from '../src/academic/inbox-types'
import { rateLimitProblem, recordMailLimit } from './mail-backoff'
import type { Database } from './storage'
import { object, Problem, validEmail } from './validation'

export type InboundMessage = Omit<InboxMessage, 'replies' | 'pending'> & {
  messageId: string
  references: string
}

const endpoint = 'https://api.resend.com/emails/receiving'
const pageSize = 25
const maxBytes = 2 * 1024 * 1024
const maxText = 64_000
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v)
const invalidResponse = () => new Problem('The email provider returned an invalid response.', 502)
const missing = () => new Problem('This message is unavailable in the Achieva inbox.', 404)
const tooLarge = () => new Problem('This email is too large to open in Achieva.', 413)

// Bound decoded data as it arrives, even on compressed and chunked responses.
async function readJson(response: Response) {
  if (!response.body) throw invalidResponse()
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body.cancel()
    throw tooLarge()
  }
  const stream = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let json = ''
  while (true) {
    const { done, value } = await stream.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > maxBytes) {
      await stream.cancel()
      throw tooLarge()
    }
    json += decoder.decode(value, { stream: true })
  }
  const data: unknown = JSON.parse(json + decoder.decode())
  if (!object(data)) throw invalidResponse()
  return data
}

async function receive(key: string, mailbox: string, suffix: string, db?: Database) {
  if (!validEmail(mailbox) || !key.trim())
    throw new Problem('Check the Achieva inbox settings.', 503)
  try {
    const response = await fetch(endpoint + suffix, {
      headers: {
        Authorization: 'Bearer ' + key.trim(),
        'User-Agent': 'Achieva/1.0',
        'Cache-Control': 'no-store',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.ok) return await readJson(response)
    // Provider diagnostics can contain other addresses, headers, and private URLs.
    void response.body?.cancel().catch(() => {})
    switch (response.status) {
      case 401:
      case 403:
        throw new Problem('Check that the Resend key has permission to read received emails.', 503)
      case 404:
        throw missing()
      case 429:
        // Keep reads available during a send hold so an interrupted reply
        // can still be reconciled. A new provider limit may extend the hold.
        throw db ? await recordMailLimit(db, response) : rateLimitProblem(response)
      default:
        throw new Problem('Could not retrieve email from the provider. Try again later.', 502)
    }
  } catch (error) {
    if (error instanceof Problem) throw error
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
      throw new Problem('The inbox request timed out. Please try again.', 504)
    throw new Problem('Could not load the inbox. Try again later.', 502)
  }
}

const unsafe = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/
function label(value: unknown, limit: number) {
  return typeof value === 'string'
    ? value.slice(0, limit).replace(new RegExp(unsafe, 'g'), ' ').trim()
    : ''
}

// Accept exactly one bare or display-name address. Ambiguous input never
// becomes a destination, even if the last angle-bracketed address looks valid.
function address(value: unknown) {
  if (typeof value !== 'string' || value.length > 600 || unsafe.test(value)) return null
  const raw = value.trim()
  const match = /^(?:"([^"<>]*)"\s*|([^"<>@,;:]*))<([^<>]+)>$/.exec(raw)
  const email = match ? match[3]!.trim() : raw
  const name = match ? (match[1] ?? match[2] ?? '').trim() : ''
  if (name.includes('@') && name.toLowerCase() !== email.toLowerCase()) return null
  return validEmail(email) ? { email, name: name.slice(0, 160) || email } : null
}

type Item = Record<string, unknown>

function summary(item: unknown, mailbox: string, team?: TeamMailbox): InboxSummary | null {
  // Never rely on the provider's list filter alone. The detail endpoint is
  // account-wide and can also return mail addressed to other domains.
  if (
    !object(item) ||
    !Array.isArray(item.to) ||
    !item.to.some((value) => address(value)?.email.toLowerCase() === mailbox.toLowerCase())
  )
    return null
  const sender = address(item.from)
  if (
    team &&
    (mailbox !== team.mailbox ||
      sender?.email.toLowerCase() !== team.recipient ||
      item.to.length !== 1 ||
      [item.cc, item.bcc].some((v) => v != null && (!Array.isArray(v) || v.length > 0)))
  )
    return null
  if (
    !uuid(item.id) ||
    typeof item.created_at !== 'string' ||
    !Number.isFinite(Date.parse(item.created_at))
  )
    throw invalidResponse()
  return {
    id: item.id,
    from: sender?.name ?? 'Unknown sender',
    fromAddress: sender?.email ?? '',
    subject: label(item.subject, 300) || '(No subject)',
    receivedAt: new Date(item.created_at).toISOString(),
    attachmentCount: Array.isArray(item.attachments) ? item.attachments.length : 0,
  }
}

export async function listInbound(
  key: string,
  mailbox: string,
  after?: string,
  db?: Database,
  team?: TeamMailbox,
): Promise<{ messages: InboxSummary[]; next: string | null }> {
  const query = new URLSearchParams({ to: mailbox, limit: String(pageSize) })
  if (after !== undefined) {
    if (!uuid(after)) throw new Problem('Invalid inbox cursor.', 400)
    if (team) after = await requireMailAccess(team, 'cursor', after)
    query.set('after', after)
  }
  const result = await receive(key, mailbox, '?' + query, db)
  if (
    !Array.isArray(result.data) ||
    result.data.length > pageSize ||
    typeof result.has_more !== 'boolean'
  )
    throw invalidResponse()
  const messages: InboxSummary[] = []
  for (const item of result.data) {
    const row = summary(item, mailbox, team)
    if (row) messages.push(row)
  }
  // A cursor must never reveal an ID belonging to another mailbox.
  let next: string | null = null
  if (result.has_more && team) {
    // Do not strand a valid older reply behind a full page of unrelated mail.
    const tail = result.data.at(-1)
    if (!object(tail) || !uuid(tail.id) || tail.id === after) throw invalidResponse()
    next = await grantMailAccess(team, 'cursor', tail.id)
  } else if (result.has_more) {
    next = messages.at(-1)?.id ?? null
    if (next && next === after) throw invalidResponse()
  }
  return { messages, next }
}

function header(item: Item, name: string) {
  if (!object(item.headers)) return undefined
  const entries = Object.entries(item.headers).filter(([key]) => key.toLowerCase() === name)
  if (!entries.length) return undefined
  return entries.length === 1 ? entries[0]![1] : null
}

function replyDestination(item: Item, from: string, mailbox: string) {
  if (!from) return null
  let reply = item.reply_to
  const raw = header(item, 'reply-to')
  if (reply == null || (Array.isArray(reply) && !reply.length)) reply = raw
  if (Array.isArray(reply)) {
    if (reply.length !== 1) return null
    reply = reply[0]
  }
  const target = reply === undefined ? from : address(reply)?.email
  if (!target || target.toLowerCase() === mailbox.toLowerCase()) return null
  // Reject conflicting provider and MIME headers, including duplicate headers.
  if (raw !== undefined && address(raw)?.email.toLowerCase() !== target.toLowerCase()) return null
  return target
}

// Forward only bounded RFC message identifiers. Do not reflect arbitrary
// header values or a provider's internal email UUID into outbound headers.
function messageId(value: unknown) {
  return typeof value === 'string' &&
    value.length <= 254 &&
    /^<[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+)*@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*>$/.test(
      value,
    )
    ? value
    : ''
}

function references(value: unknown, current: string) {
  if (!current || typeof value !== 'string' || value.length > 4096 || unsafe.test(value)) return ''
  const ids = value.trim().split(/ +/)
  if (!ids.every(messageId)) return ''
  const unique = [...new Set(ids.filter((id) => id !== current))]
  while (unique.join(' ').length > 680) unique.shift()
  return unique.join(' ')
}

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
}
function entity(token: string, name: string) {
  if (!name.startsWith('#')) return entities[name.toLowerCase()] ?? token
  const code = Number(name.slice(1).toLowerCase().replace(/^x/, '0x'))
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : ''
}

// Plain text only. Never dereference links or render the original HTML.
// This fallback preserves common line breaks without exposing tag attributes.
function htmlText(html: string) {
  let hidden = ''
  let text = ''
  for (const [part] of html.matchAll(/<[^<>]*>|[^<]+|</g)) {
    if (part.startsWith('<')) {
      const tag = /^<(\/?[a-z0-9]+)/i.exec(part)?.[1]?.toLowerCase()
      if (hidden) {
        if (tag === '/' + hidden) hidden = ''
      } else if (tag && /^(script|style|head|svg|template|iframe|object)$/.test(tag)) hidden = tag
      else if (tag && /^\/?(br|p|div|li|tr|h[1-6]|blockquote|hr)$/.test(tag)) text += '\n'
      else if (tag === '/td') text += ' '
    } else if (!hidden) {
      text += part.replace(/\s+/g, ' ').replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, entity)
    }
  }
  return text.replace(/\n{3,}/g, '\n\n')
}

export async function getInbound(
  key: string,
  mailbox: string,
  id: string,
  db?: Database,
  team?: TeamMailbox,
): Promise<InboundMessage> {
  if (!uuid(id)) throw new Problem('Invalid message ID.', 400)
  // CID references keep inline images out of the response body.
  const item = await receive(key, mailbox, '/' + id + '?html_format=cid', db)
  const row = summary(item, mailbox, team)
  if (!row || row.id !== id) throw missing()
  const text = (
    typeof item.text === 'string' && item.text.trim()
      ? item.text
      : typeof item.html === 'string'
        ? htmlText(item.html)
        : ''
  )
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
  const original = messageId(item.message_id || header(item, 'message-id'))
  const target = replyDestination(item, row.fromAddress, mailbox)
  return {
    ...row,
    text: text.slice(0, maxText),
    truncated: text.length > maxText,
    attachments: Array.isArray(item.attachments)
      ? item.attachments.slice(0, 50).map((file) => ({
          name: label(file?.filename, 180) || 'Attachment',
          size: Number.isSafeInteger(file?.size) && file.size >= 0 ? file.size : null,
        }))
      : [],
    replyTo: team && target?.toLowerCase() !== team.recipient ? null : target,
    messageId: original,
    references: references(header(item, 'references'), original),
  }
}
