import { normalizedEmail } from '../src/academic/student-email'
import { reminderDetail } from '../src/academic/task-details'
import { renderReminder } from '../src/academic/mail-template'
import {
  deliveryExclusion,
  retryExpired,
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

export type Provider = { RESEND_API_KEY?: string; ALERT_FROM?: string }

export function configured(env: Provider) {
  const from = env.ALERT_FROM?.trim() ?? ''
  const sender = from.match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? from
  return !!env.RESEND_API_KEY?.trim() && validEmail(sender)
}

type PendingMail = Mail & {
  reservedAt?: number
  sendBefore?: number
  retrying?: boolean
  fromWaiting?: boolean
  inactive?: true
}

// Keep provider history in the existing server-owned outbox. Inactive records
// are never shown in the workspace, sent automatically or offered for retry.
export function visibleMail(mail: PendingMail[]): Mail[] {
  return mail.filter((m) => !m.inactive)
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
  const highSince = clockRefresh ? new Map<Risk, number>() : undefined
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
    const entry: PendingMail = prior
      ? { ...prior }
      : logEntry(student, task, highSince?.get(risk) ?? now, content)
    if (needsReview && entry.status === 'preview') entry.status = 'waiting'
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
    if (
      m.status === 'queued' &&
      Date.now() - (m.reservedAt ?? Date.parse(m.firstAttemptAt ?? m.createdAt)) > 90_000
    ) {
      clearReservation(m)
      delete m.failureReason
      m.status = 'failed'
      m.error = 'Delivery confirmation was interrupted. Check the provider log before retrying.'
    }
  }
}

// A provider "sent" receipt means accepted for delivery, not confirmed inbox placement.
// Never forward a secret on a redirect or expose the provider response to the client.
export async function deliver(entry: PendingMail, env: Provider) {
  if (!configured(env) || entry.status !== 'queued') return
  // The database claim can cross the cutoff. Recheck immediately before sending.
  const { sendBefore, retrying, fromWaiting } = entry
  clearReservation(entry)
  const now = Date.now()
  if (sendBefore === undefined || !(sendBefore > now)) {
    entry.status = retrying ? 'failed' : fromWaiting ? 'waiting' : 'preview'
    if (!retrying) {
      delete entry.firstAttemptAt
      delete entry.snapshot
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
  delete entry.failureReason
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY!.trim(),
        'Content-Type': 'application/json',
        'Idempotency-Key': 'achieva/' + entry.id,
      },
      body: JSON.stringify({
        from: env.ALERT_FROM!.trim(),
        to: [entry.to],
        subject: entry.subject,
        text: entry.body,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    })
    if (response.ok && typeof ((await response.json()) as { id?: string }).id === 'string') {
      entry.status = 'sent'
      return
    }
    entry.error = response.ok
      ? 'No delivery receipt was returned. Check the provider log.'
      : 'The provider rejected the request (HTTP ' +
        response.status +
        '). Check your sending settings.'
  } catch {
    entry.error = 'Delivery could not be confirmed. Check the provider log before retrying.'
  }
  entry.status = 'failed'
}
