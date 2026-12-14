import { taskQualifier } from './task-details'
import { normalizedEmail } from './student-email'
import { useWorkspace, Modal } from './workspace'
import type { Mail } from './types'
import { deliveryExclusion, retryExpired } from './mail-policy'
import type { MailRow } from './mail-list'

export function providerPause(m: Mail, now: number) {
  if (m.status === 'sent' || m.status === 'queued') return undefined
  return m.retryAfter !== undefined && m.retryAfter > now ? m.retryAfter : undefined
}

export function pauseAdvice(until: number) {
  const time = new Date(Math.ceil(until / 1000) * 1000).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  })
  return (
    'The email provider reached its sending limit. Wait until ' +
    time +
    ' before trying again. Nothing sends automatically when the pause ends.'
  )
}

export function deliveryBlock(row: MailRow, allowed: string[] | undefined, now: number) {
  const { m, who, task } = row
  if (!who || !task) return 'The student or task is unavailable.'
  if (m.status !== 'preview' && m.status !== 'waiting' && m.status !== 'failed')
    return 'This message has already been submitted.'
  if (Date.parse(task.due) <= now) return 'The deadline has passed.'
  if (m.retryBlocked || retryExpired(m, now)) return 'Delivery is closed.'
  const pause = providerPause(m, now)
  if (pause) return pauseAdvice(pause)
  if (allowed && !allowed.includes(task.courseId))
    return 'This course is outside your delivery settings.'
  if (normalizedEmail(who.email) !== normalizedEmail(m.to)) return 'The recipient address changed.'
  return deliveryExclusion(who)
}

export function MailReview({
  batch,
  close,
  done,
}: {
  batch: Mail[]
  close: () => void
  done: () => void
}) {
  const { mail, data, emailConfigured, busy, sendMail, risks } = useWorkspace()
  const rows = batch.map((m) => {
    const task = data.tasks.find((t) => t.id === m.taskId)
    return {
      m,
      task,
      who: data.students.find((s) => s.id === m.studentId),
      course: data.courses.find((c) => c.id === task?.courseId),
    }
  })
  const now = Date.now()
  const blocks = rows.map((row) => {
    const { m } = row
    const current = mail.find((entry) => entry.id === m.id)
    if (
      !current ||
      current.status !== m.status ||
      current.to !== m.to ||
      current.body !== m.body ||
      current.subject !== m.subject ||
      !risks.some(
        (r) => r.studentId === m.studentId && r.taskId === m.taskId && r.level === 'High',
      ) ||
      data.completed[m.studentId]?.includes(m.taskId) ||
      data.grades.some((g) => g.taskId === m.taskId && g.studentId === m.studentId)
    )
      return 'This reminder changed. Review the latest list.'
    // The provider can pause the outbox after this review was opened.
    return deliveryBlock({ ...row, m: current }, data.mailCourses, now)
  })
  const recipients = new Set(batch.map((m) => m.studentId)).size
  const live = data.emailEnabled && emailConfigured
  const ready = live && batch.length > 0 && batch.length <= 8 && !blocks.some(Boolean)
  return (
    <Modal
      title={batch.length === 1 ? 'Review reminder' : 'Review selected reminders'}
      onClose={close}
      wide
    >
      <div className="sgDetail">
        <p>
          {batch.length} {batch.length === 1 ? 'message' : 'messages'} for {recipients}{' '}
          {recipients === 1 ? 'recipient' : 'recipients'}. Each reminder is addressed separately.
        </p>
        {rows.map(({ m, task, who, course }, i) => (
          <details open={i === 0} key={m.id} className="mailReview">
            <summary>
              {who?.name} · {m.to}
              <br />
              <small>
                {course?.code} · {task?.title}
                {task && taskQualifier(task, data.tasks)}
              </small>
            </summary>
            <article className="sgMessage">
              <strong>{m.subject}</strong>
              <p>{m.body}</p>
            </article>
            {blocks[i] && <p role="status">{blocks[i]}</p>}
          </details>
        ))}
        {!live ? (
          <p>Preview mode is on. No email will be sent.</p>
        ) : !ready ? (
          <p role="alert">
            One or more reminders cannot be sent. Review the list and select only eligible messages.
          </p>
        ) : (
          <p>Confirm to send only the reminders listed above.</p>
        )}
        <div className="actions">
          <button className="btn" onClick={close}>
            {live ? 'Cancel' : 'Close'}
          </button>
          <button
            className="btn primary"
            disabled={busy || !ready}
            onClick={async () => {
              if (!ready) return
              if (
                await sendMail(
                  batch.map(({ studentId, taskId, status }) => ({
                    studentId,
                    taskId,
                    status: status === 'waiting' ? 'waiting' : 'preview',
                  })),
                )
              )
                done()
            }}
          >
            {batch.length === 1 ? 'Send reminder' : 'Send ' + batch.length + ' reminders'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
