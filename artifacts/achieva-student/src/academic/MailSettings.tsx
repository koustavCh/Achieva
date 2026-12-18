import { useState } from 'react'
import { pauseAdvice } from './MailReview'
import { deliveryCounts } from './mail-policy'
import { Modal, useWorkspace } from './workspace'

export function MailSettings({ close }: { close: () => void }) {
  const { data, save, emailConfigured, busy, deliverySetup: setup, testDelivery, providerHold, teamRecipient } =
    useWorkspace()
  const [code, setCode] = useState('')
  const [issue, setIssue] = useState('')
  const ready = setup?.keyPresent && setup.senderPresent && setup.inbox
  async function sendTest() {
    if (!ready || busy || code || providerHold) return
    setIssue('')
    try {
      setCode(await testDelivery())
    } catch (error) {
      setIssue(error instanceof Error ? error.message : 'Check the provider log before retrying.')
    }
  }
  const [manual, setManual] = useState(data.mailManual ?? !data.emailEnabled)
  const [ids, setIds] = useState(() =>
    data.courses
      .filter((c) => !data.mailCourses || data.mailCourses.includes(c.id))
      .map((c) => c.id),
  )
  const [confirm, setConfirm] = useState(false)
  const courses = data.courses.filter((c) => ids.includes(c.id))
  const { eligible } = deliveryCounts(data.students, courses)
  const canEnable = emailConfigured && eligible > 0 && courses.length > 0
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
            {eligible} eligible {eligible === 1 ? 'recipient' : 'recipients'} across these courses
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
        {setup && (
          <div className="mailCheck">
            <strong>Test email delivery</strong>
            {teamRecipient && (
              <p>
                This test goes only to {teamRecipient}. Reply from that exact address without
                adding other recipients, then open Emails → Inbox and select Refresh.
              </p>
            )}
            {!ready && (
              <p>
                {!setup.keyPresent && (
                  <>
                    Add <code>RESEND_API_KEY</code> as a secret in the private site settings.{' '}
                  </>
                )}
                {!setup.senderPresent && (
                  <>
                    Set <code>ALERT_FROM</code> to a Resend sender.{' '}
                  </>
                )}
                {!setup.inbox && (
                  <>
                    Set <code>ACHIEVA_TEST_TO</code> to your test inbox.{' '}
                  </>
                )}
                Redeploy after changing the settings.
              </p>
            )}
            {setup.testOnly && (
              <p>
                The Resend test sender can only reach its account owner. Student reminders stay in
                preview until you set a verified sender.
              </p>
            )}
            {ready && !code && (
              <p>
                Send one test to {setup.inbox}. It contains no student data and won’t change your
                settings.
              </p>
            )}
            {ready && !code && (
              <button type="button" className="btn" disabled={busy || !!providerHold} onClick={sendTest}>
                Send test email
              </button>
            )}
            {code && (
              <p role="status">
                Resend accepted the test. Check {setup.inbox} for{' '}
                <strong>Achieva delivery test {code}</strong> to confirm arrival. Repeated tests
                within the same 10-minute window use the same code.
              </p>
            )}
            {issue && <p role="alert">{issue}</p>}
            {providerHold && !code && <p role="status">{pauseAdvice(providerHold)}</p>}
          </div>
        )}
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
            {courses.length} selected · {eligible} eligible{' '}
            {eligible === 1 ? 'recipient' : 'recipients'}. New courses require selection.
          </p>
        </fieldset>
        {!setup && !emailConfigured && (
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
