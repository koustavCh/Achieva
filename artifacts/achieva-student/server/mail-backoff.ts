import type { Database } from './storage'
import { Problem } from './validation'

// Keep only the provider's public retry timing. Never echo its raw errors or headers.
export function rateLimitProblem(response: Response): Problem {
  const now = Date.now()
  const value = response.headers.get('Retry-After')?.trim() ?? ''
  const time = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)
      ? Date.parse(value)
      : NaN
  const valid = Number.isFinite(new Date(time).getTime()) && time > now
  const retryAfter = valid ? time : now + 1000
  const timing = valid
    ? 'Retry no earlier than ' + new Date(Math.ceil(retryAfter / 1000) * 1000).toUTCString() + '.'
    : 'Wait before retrying.'
  return new Problem(
    'Resend reached a request or quota limit (HTTP 429). ' + timing + ' If this continues, check your quota.',
    429,
    retryAfter,
  )
}

// One durable clock across requests, tabs and channels. A later response
// carrying a shorter wait can never shorten one that another request recorded.
const channel = 'resend'

export async function mailHold(db: Database) {
  const row = (await db
    .prepare('SELECT retry_after FROM mail_backoff WHERE channel = ?')
    .bind(channel)
    .first()) as { retry_after: number } | null
  return row && row.retry_after > Date.now() ? row.retry_after : undefined
}

export function heldUntil(time: number) {
  return new Problem(
    'Resend paused requests (HTTP 429). Retry no earlier than ' +
      new Date(Math.ceil(time / 1000) * 1000).toUTCString() + '.',
    429,
    time,
  )
}

export async function assertMailReady(db: Database) {
  const until = await mailHold(db)
  if (until) throw heldUntil(until)
}

export async function recordMailLimit(db: Database, response: Response) {
  const issue = rateLimitProblem(response)
  const row = (await db
    .prepare(
      `INSERT INTO mail_backoff (channel, retry_after) VALUES (?, ?)
       ON CONFLICT(channel) DO UPDATE SET retry_after = max(retry_after, excluded.retry_after)
       RETURNING retry_after`,
    )
    .bind(channel, issue.retryAfter!)
    .first()) as { retry_after: number }
  return row.retry_after > issue.retryAfter! ? heldUntil(row.retry_after) : issue
}
