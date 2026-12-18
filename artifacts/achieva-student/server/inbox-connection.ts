import { listInbound } from './inbound'
import type { Database } from './storage'
import { Problem } from './validation'

export type InboxEnv = {
  TEAM_RECIPIENT?: string
  ACHIEVA_INBOX_OWNER?: string
  ACHIEVA_INBOX_WRAP_KEY?: string
  RESEND_INBOX_API_KEY?: string
}

export type Mailbox = { db: Database; owner: string; address: string; env: InboxEnv }
type Sealed = { nonce: string; ciphertext: string }
const unavailable = () =>
  new Problem('The private inbox connection is unavailable. Check its configuration.', 503)

const encode = (value: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(value)))
const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
async function wrappingKey(env: InboxEnv) {
  if (!env.ACHIEVA_INBOX_WRAP_KEY) throw unavailable()
  const bytes = decode(env.ACHIEVA_INBOX_WRAP_KEY)
  if (bytes.length !== 32) throw unavailable()
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
function params(box: Mailbox, iv: Uint8Array<ArrayBuffer>) {
  // A connection cannot be copied to a different owner or sender address.
  const additionalData = new TextEncoder().encode(
    JSON.stringify(['achieva-inbox-v1', box.owner, box.address]),
  )
  return { name: 'AES-GCM', iv, additionalData }
}
async function connection({ db, owner, address }: Mailbox) {
  return (await db
    .prepare('SELECT nonce, ciphertext FROM inbox_connections WHERE owner_id=? AND mailbox=?')
    .bind(owner, address)
    .first()) as Sealed | null
}

export async function connectionStatus(box: Mailbox) {
  if (box.env.RESEND_INBOX_API_KEY?.trim()) return { connected: true }
  if ('TEAM_RECIPIENT' in box.env) throw unavailable()
  if (await connection(box)) return { connected: true }
  await wrappingKey(box.env)
  return { connected: false }
}

// Only a signed-in instructor at the configured owner ID can initialize an
// empty slot. Neither reading an existing secret nor overwriting it is exposed.
export async function connect(box: Mailbox, key: unknown) {
  if ('TEAM_RECIPIENT' in box.env)
    throw new Problem('The team inbox connection is managed by the site owner.', 403)
  const conflict = () => new Problem('This inbox is already connected. Refresh to continue.', 409)
  if ((await connectionStatus(box)).connected) throw conflict()
  if (typeof key !== 'string' || !/^re_[a-zA-Z0-9_-]{16,190}$/.test(key))
    throw new Problem('Enter the Resend key created for incoming email.')
  await listInbound(key, box.address, undefined, box.db)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    params(box, iv),
    await wrappingKey(box.env),
    new TextEncoder().encode(key),
  )
  const result = await box.db
    .prepare(
      'INSERT OR IGNORE INTO inbox_connections (owner_id, mailbox, nonce, ciphertext) VALUES (?, ?, ?, ?)',
    )
    .bind(box.owner, box.address, encode(iv), encode(data))
    .run()
  if (result.meta.changes !== 1) throw conflict()
  return { ok: true }
}

export async function readKey(box: Mailbox) {
  const dedicated = box.env.RESEND_INBOX_API_KEY?.trim()
  if (dedicated) return dedicated
  if ('TEAM_RECIPIENT' in box.env) throw unavailable()
  const row = await connection(box)
  if (!row) throw unavailable()
  try {
    const data = await crypto.subtle.decrypt(
      params(box, decode(row.nonce)),
      await wrappingKey(box.env),
      decode(row.ciphertext),
    )
    return new TextDecoder().decode(data)
  } catch {
    throw unavailable()
  }
}
