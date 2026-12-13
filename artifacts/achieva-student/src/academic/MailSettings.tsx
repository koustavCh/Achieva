import { useState } from 'react'
import { deliveryExclusion } from './mail-policy'
import { Modal, useWorkspace } from './workspace'

export function MailSettings({ close }: { close: () => void }) {
  const { data, save, emailConfigured, busy } = useWorkspace()
  const [manual, setManual] = useState(data.mailManual ?? !data.emailEnabled)
  const [ids, setIds] = useState(() =>
    data.courses
      .filter((c) => !data.mailCourses || data.mailCourses.includes(c.id))
      .map((c) => c.id),
  )
  const [confirm, setConfirm] = useState(false)
  const courses = data.courses.filter((c) => ids.includes(c.id))
  const recipients = data.students.filter(
    (s) => !deliveryExclusion(s) && s.courseIds.some((id) => ids.includes(id)),
  )
  const canEnable = emailConfigured && recipients.length > 0 && courses.length > 0
  const enabled = data.emailEnabled && emailConfigured
  const commit = async (on: boolean) => {
    if (on && !canEnable) return
    if (
      await save(
        (d) => {
          d.mailCourses = courses.map((c) => c.id)
          d.mailManual = manual
          d.emailEnabled = on
        },
        on
          ? manual
            ? 'Manual delivery enabled'
            : 'Automatic delivery enabled'
          : 'Preview settings saved',
      )
    )
      close()
  }
  if (confirm)
    return (
      <Modal
        title={manual ? 'Enable manual delivery?' : 'Enable automatic email?'}
        onClose={() => setConfirm(false)}
      >
        <div className="sgDetail">
          <p>
            {manual
              ? 'Only reminders you review and confirm can be sent. Enabling manual delivery sends no email.'
              : 'This can immediately send up to eight eligible reminders. Future instructor saves can also send email.'}
          </p>
          <strong>
            {recipients.length} eligible {recipients.length === 1 ? 'recipient' : 'recipients'}{' '}
            across these courses
          </strong>
          <ul>
            {courses.map((c) => (
              <li key={c.id}>
                {c.code} · {c.name}
              </li>
            ))}
          </ul>
          <p>
            Only opted-in students with open, high-risk tasks before their deadlines can receive a
            reminder.
          </p>
          <div className="actions">
            <button className="btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy || !canEnable}
              onClick={() => commit(true)}
            >
              {manual ? 'Enable manual delivery' : 'Enable and send'}
            </button>
          </div>
        </div>
      </Modal>
    )
  return (
    <Modal title="Delivery settings" onClose={close} wide>
      <div className="sgDetail">
        <p>
          {enabled
            ? 'Live delivery is enabled.'
            : 'Preview mode is on. You can save preferences before enabling delivery.'}{' '}
          Filters only change the reminder list.
        </p>
        <fieldset className="mailOptions">
          <legend>Delivery mode</legend>
          <label>
            <input type="radio" name="mode" checked={manual} onChange={() => setManual(true)} />
            <span>
              <strong>Manual review</strong>Choose individual reminders or a group and confirm each
              submission.
            </span>
          </label>
          <label>
            <input type="radio" name="mode" checked={!manual} onChange={() => setManual(false)} />
            <span>
              <strong>Automatic</strong>Instructor saves can send up to eight reminders. Review
              additional messages under Waiting.
            </span>
          </label>
        </fieldset>
        <fieldset className="mailOptions">
          <legend>Courses allowed to send</legend>
          <div className="mailTools">
            <button className="textLink" onClick={() => setIds(data.courses.map((c) => c.id))}>
              All active courses
            </button>
            <button className="textLink" onClick={() => setIds([])}>
              Clear selection
            </button>
          </div>
          <div className="mailCourseList">
            {data.courses.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(c.id)}
                  onChange={(e) =>
                    setIds(e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))
                  }
                />
                <span>
                  {c.code} · {c.name}
                </span>
              </label>
            ))}
          </div>
          <p className="sgFine" role="status">
            {courses.length} selected · {recipients.length} eligible{' '}
            {recipients.length === 1 ? 'recipient' : 'recipients'}. New courses require selection.
          </p>
        </fieldset>
        {!emailConfigured && (
          <p>
            To enable delivery, set <code>RESEND_API_KEY</code> and a verified sender in{' '}
            <code>ALERT_FROM</code> on the private server. Reload after setup.
          </p>
        )}
        <p className="sgFine">
          Record consent in Students. Sample students and placeholder addresses stay in preview.
          Only future deadlines qualify. Failed attempts can be retried for 23 hours after the first
          attempt.
        </p>
        <div className="actions">
          <button className="btn" onClick={close}>
            Close
          </button>
          {enabled ? (
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                if (
                  await save((d) => {
                    d.emailEnabled = false
                  }, 'Email delivery disabled')
                )
                  close()
              }}
            >
              Disable email
            </button>
          ) : (
            <button className="btn" disabled={busy} onClick={() => commit(false)}>
              Save preferences
            </button>
          )}
          <button
            className="btn primary"
            disabled={busy || !canEnable}
            onClick={() => setConfirm(true)}
          >
            {enabled ? 'Review changes' : 'Enable email'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
