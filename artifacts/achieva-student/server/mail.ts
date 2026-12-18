import { TeamSendLimit, claimTeamSend, checkRecipient, teamMailbox, type TeamMailEnv } from './team-mail'
import { assertMailReady, heldUntil, rateLimitProblem, recordMailLimit } from './mail-backoff'
import { payloadDigest } from './mail-payload'
import { normalizedEmail } from '../src/academic/student-email'
import { searchKey } from '../src/academic/student-identity'
import { reminderDetail } from '../src/academic/task-details'
import { renderReminder } from '../src/academic/mail-template'
import {
  deliveryExclusion,
  previewRestarted,
  retryExpired,
  reservationExpiresAt,
  mailPair as pair,
  openHighRisks,
} from '../src/academic/mail-policy'
import { calculateRisks } from '../src/academic/risk'
import {
  isAssigned,
  type Data,
  type Mail,
  type Risk,
  type Student,
  type Task,
} from '../src/academic/types'
import { Problem, validEmail, object } from './validation'

export type Provider = TeamMailEnv & {
  RESEND_API_KEY?: string
}

// A rename also replaces unsent previews. Retain earlier titles once per task,
// outside student records and message bodies. Never trust a client-supplied history.
export function rememberMailTitles(before: Data, after: Data) {
  const previous = new Map(before.tasks.map((task) => [task.id, task]))
  const saved: Record<string, string[]> = {}
  for (const task of after.tasks) {
    const prior = previous.get(task.id)
    if (!prior || prior.courseId !== task.courseId) continue
    const titles = new Map<string, string>()
    for (const name of [...(before.mailTaskTitles?.[task.id] ?? []), prior.title]) {
      titles.set(searchKey(name), name)
    }
    titles.delete(searchKey(task.title))
    if (titles.size) saved[task.id] = [...titles.values()]
  }
  if (Object.keys(saved).length) after.mailTaskTitles = saved
  else delete after.mailTaskTitles
}

export function senderAddress(env: Provider) {
  const from = env.ALERT_FROM?.trim() ?? ''
  const sender = from.match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? from
  return validEmail(sender) ? sender.toLowerCase() : ''
}

// The provider's test domain may only send to the Resend account owner.
// Never let that configuration authorize student reminders.
export function configured(env: Provider) {
  const sender = senderAddress(env)
  return !!env.RESEND_API_KEY?.trim() && !!sender && !sender.endsWith('@resend.dev')
}

export function testInbox(env: Provider, signedInEmail: string | null) {
  const email = (teamMailbox(env)?.recipient ?? env.ACHIEVA_TEST_TO ?? signedInEmail)?.trim()
  return validEmail(email) ? email : undefined
}

export function deliverySetup(env: Provider, signedInEmail: string | null) {
  const sender = senderAddress(env)
  const inbox = testInbox(env, signedInEmail)
  return {
    keyPresent: !!env.RESEND_API_KEY?.trim(),
    senderPresent: !!sender,
    testOnly: sender.endsWith('@resend.dev'),
    inbox: inbox && inbox[0] + '•••@' + inbox.split('@')[1],
  }
}

type PendingMail = Mail & {
  sendBefore?: number
  retrying?: boolean
  fromWaiting?: boolean
  inactive?: true
  payloadDigest?: string
}

// Keep provider history in the existing server-owned outbox. Inactive records
// are never shown in the workspace, sent automatically or offered for retry.
export function visibleMail(mail: PendingMail[]): Mail[] {
  return mail.filter((m) => !m.inactive).map(({ payloadDigest: _, ...entry }) => entry)
}

export async function verifiedMail(mail: PendingMail[], env: Provider, hold?: number) {
  const pending = new Map(mail.filter((m) => m.status === 'failed').map((m) => [m.id, m.payloadDigest]))
  const entries = visibleMail(mail)
  await Promise.all(entries.map(async (entry) => {
    if (hold && ['preview', 'waiting', 'failed'].includes(entry.status))
      entry.retryAfter = Math.max(hold, entry.retryAfter ?? 0)
    if (entry.status !== 'failed' || entry.retryBlocked || retryExpired(entry, Date.now()) || !configured(env))
      return
    const saved = pending.get(entry.id)
    if (!saved || saved !== (await payloadDigest(mailPayload(env, entry)))) {
      entry.retryBlocked = true
      entry.failureReason = entry.error
      entry.error = unsafePayload
    }
  }))
  return entries
}

// V6 wrote this exact server-owned marker only for overflow. An ambiguous
// failure or interrupted attempt keeps its original retry key and time limit.
const legacyOverflow = 'Sending limit for this update reached. Retry this message individually.'
const deadlinePassed = 'The task deadline has passed. Email delivery is closed.'
const changedTask =
  'The task changed or the message was edited after this attempt. Check the provider log before following up.'

function clearReservation(entry: PendingMail) {
  delete entry.reservedAt
  delete entry.sendBefore
  delete entry.retrying
  delete entry.fromWaiting
}

function logEntry(
  s: Student,
  t: Task,
  now: number,
  content: ReturnType<typeof renderReminder>,
): Mail {
  return {
    id: crypto.randomUUID(),
    taskId: t.id,
    studentId: s.id,
    to: s.email,
    ...content,
    createdAt: new Date(now).toISOString(),
    status: 'preview',
  }
}

// Identify previews by pair and snapshot version. A clock refresh can generate
// a new preview ID on a read without writing to the database.
export function readSelection(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8)
    throw new Problem('Choose one to eight reminders.')
  const targets = new Map<string, 'preview' | 'waiting'>()
  for (const item of value) {
    if (
      !object(item) ||
      Object.keys(item).length !== 3 ||
      typeof item.studentId !== 'string' ||
      typeof item.taskId !== 'string' ||
      (item.status !== 'preview' && item.status !== 'waiting')
    )
      throw new Problem('Invalid reminder. Review your selection.')
    const key = pair({ studentId: item.studentId, taskId: item.taskId })
    if (targets.has(key)) throw new Problem('Each reminder can only be selected once.')
    targets.set(key, item.status)
  }
  return targets
}

// Reconcile messages on the server. A client cannot supply the email body, URL or status.
// Retain provider receipts across risk crossings, but drop obsolete unsent previews.
export function reconcile(
  data: Data,
  previous: Mail[],
  live: boolean,
  retry?: string,
  now = Date.now(),
  targets?: ReturnType<typeof readSelection>,
  clockRefresh = false,
) {
  const students = new Map(data.students.map((s) => [s.id, s]))
  const tasks = new Map(data.tasks.map((t) => [t.id, t]))
  const courses = new Map(data.courses.map((c) => [c.id, c]))
  const highSince =
    clockRefresh || previous.some((entry) => entry.status === 'preview')
      ? new Map<Risk, number>()
      : undefined
  const active = openHighRisks(data, calculateRisks(data, now, highSince))
  // A task can have an unconfirmed attempt at a previous address. Keep its
  // original provider key and retry clock even while another address is active.
  const old = new Map<string, PendingMail[]>()
  for (const m of previous) {
    const key = pair(m)
    const bucket = old.get(key) ?? []
    bucket.push(m)
    old.set(key, bucket)
  }
  const mail: PendingMail[] = []
  let queued = 0
  for (const risk of active) {
    const student = students.get(risk.studentId)!
    const task = tasks.get(risk.taskId)!
    const key = pair(risk)
    const matches = old.get(key) ?? []
    if (matches.some((m) => m.status === 'sent')) continue
    const prior = matches.find((m) => normalizedEmail(m.to) === normalizedEmail(student.email))
    const needsReview = matches.some((m) => m.status === 'failed' || m.status === 'waiting')
    // Unattempted waiting reminders may follow an address correction, but
    // remain manual. Retain each actual failed attempt until resolved.
    old.set(
      key,
      matches.filter((m) => m !== prior && m.status === 'failed'),
    )
    const detail = reminderDetail(task, data.tasks)
    const content = renderReminder(courses.get(task.courseId)!, task, data.mailTemplate, detail)
    const start = highSince?.get(risk)
    const entry: PendingMail = prior
      ? { ...prior }
      : logEntry(student, task, clockRefresh && start !== undefined ? start : now, content)
    if (needsReview && entry.status === 'preview') entry.status = 'waiting'
    // A read-only Low interval leaves the old preview in storage. Advance it
    // to the new High run exactly as if a save had removed it during the dip.
    if (clockRefresh && start !== undefined && previewRestarted(entry, start)) {
      entry.createdAt = new Date(start).toISOString()
      delete entry.previewHighSince
    } else if (!clockRefresh && entry.status === 'preview' && !entry.firstAttemptAt) {
      // Before an edit we already processed any real clock transition.
      // A new historical start computed by that edit isn't another transition.
      if (start !== undefined && start > Date.parse(entry.createdAt)) entry.previewHighSince = start
      else delete entry.previewHighSince
    }
    delete entry.inactive
    if (entry.status === 'failed' && entry.error === legacyOverflow) {
      entry.status = 'waiting'
    }
    // Re-evaluate the current deadline on every save and read.
    if (entry.retryBlocked) {
      delete entry.retryBlocked
      if (entry.failureReason) entry.error = entry.failureReason
      else delete entry.error
      delete entry.failureReason
    }
    if (entry.status === 'preview' || entry.status === 'waiting') {
      Object.assign(entry, content, { to: student.email })
      delete entry.error
    }
    // Keep overdue estimates available for review, even when consent or delivery
    // is enabled later. Only future tasks may consume a delivery slot.
    const deadline = Date.parse(task.due)
    // A retry reuses the original body and key. Extending a deadline cannot
    // make an obsolete reminder safe to resend.
    const staleAttempt =
      entry.status === 'failed' &&
      (entry.body !== content.body || entry.subject !== content.subject)
    if (!(deadline > now) || staleAttempt) {
      const reason = deadline > now ? changedTask : deadlinePassed
      if (retry === entry.id) throw new Problem(reason)
      if (entry.status !== 'queued') {
        if (entry.status === 'failed' && entry.error) entry.failureReason = entry.error
        entry.retryBlocked = true
        entry.error = reason
      }
      mail.push(entry)
      continue
    }
    const retrying = retry === entry.id && entry.status === 'failed'
    const selected = targets?.get(key) === entry.status
    const fromWaiting = (retry === entry.id || selected) && entry.status === 'waiting'
    if (
      live &&
      data.emailEnabled &&
      !deliveryExclusion(student) &&
      (!data.mailCourses || data.mailCourses.includes(task.courseId)) &&
      (targets
        ? selected
        : retry
          ? retrying || fromWaiting
          : !data.mailManual && entry.status === 'preview')
    ) {
      // Cap one request's delivery work. Explicit retries use the original provider key.
      if (retrying && retryExpired(entry, now)) {
        throw new Problem(
          'The safe retry window has ended. Check the provider log before following up.',
        )
      }
      if (++queued <= 8) {
        entry.status = 'queued'
        delete entry.previewHighSince
        entry.reservedAt = now
        entry.sendBefore = deadline
        entry.retrying = retrying
        if (fromWaiting) entry.fromWaiting = true
        if (!retrying) {
          entry.firstAttemptAt = new Date(now).toISOString()
          const { id, code, name, section, semester, year } = courses.get(task.courseId)!
          const { id: taskId, title, courseId, kind, maxPoints, due } = task
          entry.snapshot = {
            task: { id: taskId, title, courseId, kind, maxPoints, due },
            course: { id, code, name, section, semester, year },
            detail,
          }
        }
        if (retrying && entry.error) entry.failureReason = entry.error
        delete entry.error
      } else {
        // Hold for explicit review. No delivery claim or retry clock yet.
        entry.status = 'waiting'
        delete entry.previewHighSince
      }
    }
    mail.push(entry)
  }
  // Losing eligibility (e.g. dropping a course) must not erase a receipt
  // or create a fresh delivery key for an unconfirmed attempt. Deleting
  // the student or task permanently removes their outbox records.
  for (const prior of Array.from(old.values()).flat()) {
    if (prior.status !== 'sent' && prior.status !== 'failed' && prior.status !== 'waiting') continue
    const student = students.get(prior.studentId)
    const task = tasks.get(prior.taskId)
    if (!student || !task) continue
    const entry: PendingMail = { ...prior }
    if (entry.status === 'sent' && isAssigned(student, task)) delete entry.inactive
    else entry.inactive = true
    mail.push(entry)
  }
  // A rejected group must reach neither the database nor the provider.
  if (targets && queued !== targets.size)
    throw new Problem(
      'Some reminders are no longer eligible. Review your selection before sending.',
    )
  if (retry && !mail.some((m) => m.id === retry && m.status === 'queued')) {
    throw new Problem(
      'This message is no longer eligible. Check the task, consent and delivery settings.',
    )
  }
  return mail.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}

export function recoverInterrupted(mail: PendingMail[]) {
  for (const m of mail) {
    if (m.status === 'queued' && Date.now() >= reservationExpiresAt(m)) {
      clearReservation(m)
      delete m.failureReason
      m.status = 'failed'
      m.error = 'Delivery confirmation was interrupted. Check the provider log before retrying.'
    }
  }
}

const unsafePayload =
  'The original email or sender could not be verified. Check the provider log before following up.'

function mailPayload(env: Provider, message: Pick<Mail, 'to' | 'subject' | 'body'>) {
  return JSON.stringify({
    from: env.ALERT_FROM!.trim(),
    to: [message.to],
    subject: message.subject,
    text: message.body,
  })
}

// Bind new reservations to the exact request before the atomic write. Never
// backfill an unresolved legacy attempt using the current sender settings.
export async function reservePayload(entry: PendingMail, env: Provider) {
  checkRecipient(teamMailbox(env), entry.to)
  const digest = await payloadDigest(mailPayload(env, entry))
  if (entry.retrying && entry.payloadDigest !== digest) throw new Problem(unsafePayload)
  entry.payloadDigest = digest
}

// The owner check and student reminders use the same transport and receipt rules.
// Never forward secrets on redirects or expose provider responses to the client.
async function submitEmail(
  env: Provider,
  key: string,
  body: string,
  latest?: number,
) {
  try {
    const { scope } = await claimTeamSend(env, body)
    if (latest !== undefined && Date.now() >= latest)
      return new Problem('The delivery window ended before submission. Review the reminder.', 409)
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY!.trim(),
        'Content-Type': 'application/json',
        'User-Agent': 'Achieva/1.0',
        'Idempotency-Key': 'achieva/' + scope + key,
      },
      body,
      // Workers without fetch_redirect_error reject 'error' before sending.
      // Never follow a Location header with the provider credentials.
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    })
    if (response.status >= 300 && response.status < 400)
      return 'The email provider returned a redirect. It was blocked. Check the provider log.'
    if (response.status === 429)
      return env.DB ? await recordMailLimit(env.DB, response) : rateLimitProblem(response)
    if (!response.ok)
      return (
        'The provider rejected the request (HTTP ' +
        response.status +
        '). Check your sending settings.'
      )
    const receipt: unknown = await response.json().catch(() => null)
    if (!object(receipt) || typeof receipt.id !== 'string' || !receipt.id.trim())
      return 'No delivery receipt was returned. Check the provider log.'
    return undefined
  } catch (error) {
    if (error instanceof Problem) return error
    if (error instanceof Error && error.name === 'TimeoutError')
      return 'The email provider timed out. Check the provider log before retrying.'
    return 'Delivery could not be confirmed. Check the provider log before retrying.'
  }
}

// No student, workspace, or client-provided address is used. Repeated requests
// from different tabs in the same ten-minute window share one provider key.
export async function testDelivery(env: Provider, owner: string, email: string | null) {
  const to = testInbox(env, email)
  if (!env.RESEND_API_KEY?.trim() || !senderAddress(env) || !to)
    throw new Problem('Check the sending key, sender and instructor inbox before testing.')
  const window = Math.floor(Date.now() / 600_000)
  const input = JSON.stringify([owner, to, env.ALERT_FROM, window])
  const key = await payloadDigest(input)
  const code = key.slice(0, 8).toUpperCase()
  const body = mailPayload(env, {
    to,
    subject: 'Achieva delivery test ' + code,
    body:
      'This message checks email delivery for your private Achieva workspace.\n\nConfirmation code ' +
      code +
      '\n\nNo student reminders were sent by this test.',
  })
  if (env.DB) await assertMailReady(env.DB)
  const error = await submitEmail(env, 'test/' + key, body)
  if (error instanceof Problem) throw error
  if (error) throw new Problem(error, 502)
  return { accepted: true, code }
}

// A held automatic send has no attempt, provider key usage or retry clock.
// Manual requests are rejected as a group before the versioned claim.
export function deferMail(entry: PendingMail, time: number) {
  const retrying = entry.retrying
  clearReservation(entry)
  if (retrying) {
    entry.status = 'failed'
    entry.error = entry.failureReason ?? heldUntil(time).message
    delete entry.failureReason
  } else {
    entry.status = 'waiting'
    delete entry.firstAttemptAt
    delete entry.snapshot
    delete entry.payloadDigest
  }
  entry.retryAfter = Math.max(entry.retryAfter ?? 0, time)
}

// A provider "sent" receipt means accepted for delivery, not confirmed inbox placement.
export async function deliver(entry: PendingMail, env: Provider) {
  if (!configured(env) || entry.status !== 'queued') return
  // The database claim can cross the cutoff. Recheck immediately before sending.
  const body = mailPayload(env, entry)
  const digest = await payloadDigest(body)
  const { sendBefore, retrying, fromWaiting } = entry
  clearReservation(entry)
  const now = Date.now()
  if (sendBefore === undefined || !(sendBefore > now)) {
    entry.status = retrying ? 'failed' : fromWaiting ? 'waiting' : 'preview'
    if (!retrying) {
      delete entry.firstAttemptAt
      delete entry.snapshot
      delete entry.payloadDigest
    }
    entry.retryBlocked = true
    entry.error = deadlinePassed
    return
  }
  if (retrying && retryExpired({ ...entry, status: 'failed' }, now)) {
    entry.status = 'failed'
    entry.error =
      entry.failureReason ?? 'The retry window ended before submission. Check the provider log.'
    delete entry.failureReason
    return
  }
  const failureReason = entry.failureReason
  delete entry.failureReason
  delete entry.retryAfter
  if ((retrying || entry.payloadDigest) && entry.payloadDigest !== digest) {
    entry.status = 'failed'
    entry.error = unsafePayload
    return
  }
  const error = await submitEmail(
    env,
    entry.id,
    body,
    retrying
      ? Math.min(sendBefore, Date.parse(entry.firstAttemptAt ?? entry.createdAt) + 23 * 3_600_000)
      : sendBefore,
  )
  if (error instanceof TeamSendLimit && error.retryAfter) {
    // Another tab or batch member used the last slot after preflight.
    // Retain prior provider uncertainty, but never manufacture a new attempt.
    if (retrying) {
      entry.retrying = true
      entry.failureReason = failureReason
    }
    deferMail(entry, error.retryAfter)
    return
  }
  if (error) {
    entry.status = 'failed'
    entry.error = error instanceof Problem ? error.message : error
    if (error instanceof Problem && error.retryAfter !== undefined)
      entry.retryAfter = error.retryAfter
  } else {
    entry.status = 'sent'
    delete entry.payloadDigest
  }
}
