import type { Database } from './storage'
import { object, Problem, validEmail } from './validation'

export type TeamMailEnv = {
  TEAM_RECIPIENT?: string
  ALERT_FROM?: string
  ACHIEVA_INBOX_OWNER?: string
  ACHIEVA_TEST_TO?: string
  DB?: Database
}

export type TeamMailbox = {
  owner: string
  mailbox: string
  recipient: string
  db: Database
}

const unavailable = () => new Problem('Team email is unavailable. Check your verification status.', 503)
const wrongAddress = () => new Problem('Live tests can only go to your verified Rutgers address.', 403)

// Only the authenticated Worker supplies these bindings. Never derive a destination
// from the roster, browser, deployment owner or provider's default test account.
export function teamMailbox(env: TeamMailEnv): TeamMailbox | undefined {
  if (!('TEAM_RECIPIENT' in env)) return
  const recipient = env.TEAM_RECIPIENT
  const owner = env.ACHIEVA_INBOX_OWNER
  const raw = env.ALERT_FROM?.trim() ?? ''
  const mailbox = /^Achieva <([^<>]+)>$/.exec(raw)?.[1] ?? raw
  if (
    !env.DB ||
    !owner?.trim() ||
    !/^team-[a-f0-9]{32}@notify\.myachieva\.me$/.test(mailbox) ||
    !validEmail(recipient) ||
    recipient !== recipient.toLowerCase() ||
    !/(?:@|\.)rutgers\.edu$/.test(recipient) ||
    (env.ACHIEVA_TEST_TO !== undefined && env.ACHIEVA_TEST_TO !== recipient)
  )
    throw unavailable()
  return { owner, mailbox, recipient, db: env.DB }
}

export function checkRecipient(box: TeamMailbox | undefined, recipient: unknown) {
  if (box && (!validEmail(recipient) || recipient.toLowerCase() !== box.recipient))
    throw wrongAddress()
}

// Inspect the final serialized payload. Replies, tests, manual, automatic and
// retry paths all consume the same per-tester budget. An atomic conditional
// upsert works even when several tabs submit at once. Fail closed on DB errors.
const hour = 3_600_000
const attemptsPerHour = 24
// A local refusal is certain non-delivery. Never treat a provider response,
// timeout or missing receipt as proof that a submission did not happen.
export class TeamSendLimit extends Problem {
  constructor(until: number) {
    super('Your team email limit is reached. Try again after ' + new Date(until).toUTCString() + '.', 429, until)
  }
}

// Surface this tester's limit to other tabs without pausing anyone else's mail.
// This read is advisory. The atomic write below still arbitrates races.
export async function teamSendHold(env: TeamMailEnv) {
  const box = teamMailbox(env)
  if (!box) return
  const row = (await box.db
    .prepare('SELECT hour_start FROM team_mail_limits WHERE owner_id=? AND attempts>=?')
    .bind(box.owner, attemptsPerHour)
    .first()) as { hour_start: number } | null
  if (row && row.hour_start + hour > Date.now()) return row.hour_start + hour
  return undefined
}

export async function claimTeamSend(env: TeamMailEnv, serialized: string) {
  const box = teamMailbox(env)
  if (!box) return { scope: '', release: undefined }
  const data: unknown = JSON.parse(serialized)
  if (
    !object(data) ||
    data.from !== env.ALERT_FROM?.trim() ||
    !Array.isArray(data.to) ||
    data.to.length !== 1 ||
    Object.keys(data).some((k) => !['from', 'to', 'subject', 'text', 'headers'].includes(k)) ||
    (data.headers !== undefined &&
      (!object(data.headers) ||
        Object.keys(data.headers).some((k) => !['In-Reply-To', 'References'].includes(k))))
  )
    throw wrongAddress()
  checkRecipient(box, data.to[0])
  const start = Math.floor(Date.now() / hour) * hour
  const result = await box.db
    .prepare(
      `INSERT INTO team_mail_limits (owner_id, hour_start, attempts) VALUES (?, ?, 1)
       ON CONFLICT (owner_id) DO UPDATE SET
         attempts = CASE WHEN hour_start < excluded.hour_start THEN 1 ELSE attempts + 1 END,
         hour_start = excluded.hour_start
       WHERE hour_start < excluded.hour_start
          OR (hour_start = excluded.hour_start AND attempts < ?)`,
    )
    .bind(box.owner, start, attemptsPerHour)
    .run()
  if (result.meta.changes !== 1) throw new TeamSendLimit(start + hour)
  // Browser-generated reply IDs from two team members must never share a key.
  return {
    scope: box.mailbox.split('@')[0] + '/',
    // Return only a slot for which no provider submission could have started.
    // A late cancellation must never decrement the next hour's counter.
    release: async () => {
      await box.db
        .prepare(
          'UPDATE team_mail_limits SET attempts=attempts-1 WHERE owner_id=? AND hour_start=? AND attempts>0',
        )
        .bind(box.owner, start)
        .run()
    },
  }
}

const proofLifetime = 8 * hour
type Proof = 'cursor' | 'opened'

// The cursor for an otherwise filtered-out page must still advance without
// exposing a provider ID. Opening a message records a short-lived authorization
// for the subsequent read-marker request so it needs no second provider call.
export async function grantMailAccess(box: TeamMailbox, kind: Proof, id: string) {
  const now = Date.now()
  const token = kind === 'cursor' ? crypto.randomUUID() : id
  const row = (await box.db
    .prepare(
      `INSERT INTO team_mail_access
         (owner_id, mailbox, recipient, kind, source_id, token, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (owner_id, mailbox, recipient, kind, source_id)
       DO UPDATE SET
         token = CASE WHEN expires_at <= ? THEN excluded.token ELSE token END,
         expires_at = excluded.expires_at
       RETURNING token`,
    )
    .bind(box.owner, box.mailbox, box.recipient, kind, id, token, now + proofLifetime, now)
    .first()) as { token: string } | null
  if (!row) throw unavailable()
  if (kind === 'cursor') {
    await box.db.prepare('DELETE FROM team_mail_access WHERE expires_at <= ?').bind(now).run()
  }
  return row.token
}

export async function requireMailAccess(box: TeamMailbox, kind: Proof, token: string) {
  const row = (await box.db
    .prepare(
      `SELECT source_id FROM team_mail_access
       WHERE owner_id=? AND mailbox=? AND recipient=? AND kind=? AND token=? AND expires_at>?`,
    )
    .bind(box.owner, box.mailbox, box.recipient, kind, token, Date.now())
    .first()) as { source_id: string } | null
  if (!row) {
    if (kind === 'cursor') throw new Problem('Refresh the inbox to load older messages.', 400)
    throw new Problem('This message is unavailable in the Achieva inbox.', 404)
  }
  return row.source_id
}
