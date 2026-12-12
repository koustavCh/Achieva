import { deliveryExclusion, retryExpired } from '../src/academic/mail-policy'
import { calculateRisks } from '../src/academic/risk'
import { isAssigned, type Data, type Mail, type Student, type Task } from '../src/academic/types'
import { Problem, validEmail } from './validation'

export type Provider = { RESEND_API_KEY?: string; ALERT_FROM?: string }

export function configured(env: Provider) {
  const from = env.ALERT_FROM?.trim() ?? ''
  const sender = from.match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? from
  return !!env.RESEND_API_KEY?.trim() && validEmail(sender)
}

function message(s: Student, t: Task) {
  const subject = 'Achieva study check-in'
  const due = new Date(t.due).toUTCString().replace(' GMT', ' UTC')
  const body = [
    'A study check-in was triggered for an open task on your schedule.',
    'Task type: ' + t.kind + '\nDue: ' + due,
    'Consider setting aside some time to review the material or contacting your instructor for support.',
    'This reminder uses an illustrative model. It does not affect your grade.',
    'To stop receiving these reminders, contact your instructor.',
  ].join('\n\n')
  return { to: s.email, subject, body }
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
  'The task changed after this attempt. Check the provider log before following up.'

function clearReservation(entry: PendingMail) {
  delete entry.reservedAt
  delete entry.sendBefore
  delete entry.retrying
  delete entry.fromWaiting
}

function logEntry(s: Student, t: Task, now: number): Mail {
  return {
    id: crypto.randomUUID(),
    taskId: t.id,
    studentId: s.id,
    ...message(s, t),
    createdAt: new Date(now).toISOString(),
    status: 'preview',
  }
}

const pair = ({ studentId, taskId }: { studentId: string; taskId: string }) =>
  JSON.stringify([studentId, taskId])

// Reconcile messages on the server. A client cannot supply the email body, URL or status.
// Retain provider receipts across risk crossings, but drop obsolete unsent previews.
export function reconcile(
  data: Data,
  previous: Mail[],
  live: boolean,
  retry?: string,
  now = Date.now(),
) {
  const students = new Map(data.students.map((s) => [s.id, s]))
  const tasks = new Map(data.tasks.map((t) => [t.id, t]))
  const graded = new Set(data.grades.map(pair))
  const active = calculateRisks(data, now).filter(
    (r) =>
      r.level === 'High' &&
      !graded.has(pair(r)) &&
      !data.completed[r.studentId]?.includes(r.taskId),
  )
  const old = new Map(previous.map((m) => [pair(m), m]))
  const mail: PendingMail[] = []
  let queued = 0
  for (const risk of active) {
    const student = students.get(risk.studentId)!
    const task = tasks.get(risk.taskId)!
    const key = pair(risk)
    const prior = old.get(key)
    if (prior?.status === 'sent') continue
    old.delete(key)
    const sameRecipient = prior?.to === student.email
    const entry: PendingMail = prior && sameRecipient ? { ...prior } : logEntry(student, task, now)
    delete entry.inactive
    if (entry.status === 'failed' && entry.error === legacyOverflow) {
      entry.status = 'waiting'
    }
    // Re-evaluate the current deadline on every save and read.
    if (entry.retryBlocked) {
      delete entry.retryBlocked
      delete entry.error
    }
    if (entry.status === 'preview' || entry.status === 'waiting') {
      Object.assign(entry, message(student, task))
      delete entry.error
    }
    // Keep overdue estimates available for review, even when consent or delivery
    // is enabled later. Only future tasks may consume a delivery slot.
    const deadline = Date.parse(task.due)
    // A retry reuses the original body and key. Extending a deadline cannot
    // make an obsolete reminder safe to resend.
    const staleAttempt = entry.status === 'failed' && entry.body !== message(student, task).body
    if (!(deadline > now) || staleAttempt) {
      const reason = deadline > now ? changedTask : deadlinePassed
      if (retry === entry.id) throw new Problem(reason)
      if (entry.status !== 'queued') {
        entry.retryBlocked = true
        entry.error = reason
      }
      mail.push(entry)
      continue
    }
    const retrying = retry === entry.id && entry.status === 'failed'
    const fromWaiting = retry === entry.id && entry.status === 'waiting'
    if (
      live &&
      data.emailEnabled &&
      !deliveryExclusion(student) &&
      (retry ? retrying || fromWaiting : entry.status === 'preview')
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
        if (!retrying) entry.createdAt = new Date(now).toISOString()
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
  for (const prior of old.values()) {
    if (prior.status !== 'sent' && prior.status !== 'failed' && prior.status !== 'waiting') continue
    const student = students.get(prior.studentId)
    const task = tasks.get(prior.taskId)
    if (!student || !task) continue
    const entry: PendingMail = { ...prior }
    if (entry.status === 'sent' && isAssigned(student, task)) delete entry.inactive
    else entry.inactive = true
    mail.push(entry)
  }
  if (retry && !mail.some((m) => m.id === retry && m.status === 'queued')) {
    throw new Problem(
      'This message is no longer eligible. Check the task, consent and delivery settings.',
    )
  }
  return mail.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function recoverInterrupted(mail: PendingMail[]) {
  for (const m of mail) {
    if (m.status === 'queued' && Date.now() - (m.reservedAt ?? Date.parse(m.createdAt)) > 90_000) {
      clearReservation(m)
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
  if (sendBefore === undefined || !(sendBefore > Date.now())) {
    entry.status = retrying ? 'failed' : fromWaiting ? 'waiting' : 'preview'
    entry.retryBlocked = true
    entry.error = deadlinePassed
    return
  }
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
