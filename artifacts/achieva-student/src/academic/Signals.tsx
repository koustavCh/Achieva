import { validEmail } from './student-email'
import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  CalendarPlus,
  Check,
  CheckCheck,
  Clock3,
  FileText,
  Inbox,
  Info,
  Mail as MailIcon,
  MailCheck,
  RotateCw,
  Search,
  Settings2,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react'
import { MODEL_INFO } from './risk'
import { signalId, signalLink } from './signal-link'
import { CourseFilter } from './CourseFilter'
import { searchKey, studentLabel } from './student-identity'
import { focusedCourse, includesCourse, matchesStudent, matchesMessage } from './course-scope'
import {
  dateLabel,
  isAssigned,
  score,
  kinds,
  type Risk,
  type Mail,
  type Student,
  type Task,
} from './types'
import { Modal, useWorkspace } from './workspace'
import './signals.css'

const levels = ['High', 'Moderate', 'Low'] as const
const bands = { High: '60% or higher', Moderate: '30% to under 60%', Low: 'Under 30%' }
const labels = { preview: 'Preview', queued: 'Queued', sent: 'Accepted', failed: 'Failed' }
const pageSize = 12
const keyFor = (risk: Pick<Risk, 'studentId' | 'taskId'>) =>
  JSON.stringify([risk.studentId, risk.taskId])
const percent = (risk: Risk) => Math.round(100 * risk.probability) + '%'

function useListLimit(...filters: (string | null)[]) {
  const { scope } = useWorkspace()
  const [visible, setVisible] = useState(pageSize)
  const key = JSON.stringify([scope.match, scope.ids, ...filters])
  useEffect(() => setVisible(pageSize), [key])
  return [visible, () => setVisible((v) => v + pageSize)] as const
}

function SearchBox({
  value,
  label,
  change,
}: {
  value: string
  label: string
  change: (next: string) => void
}) {
  return (
    <label className="sgSearch">
      <Search size={17} aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}
function Empty({ message, reset }: { message: string; reset?: () => void }) {
  return (
    <div className="sgEmpty">
      <Inbox size={26} aria-hidden />
      <span>{message}</span>
      {reset && (
        <button className="btn" onClick={reset}>
          Clear filters
        </button>
      )}
    </div>
  )
}
function Meter({ risk }: { risk: Risk }) {
  return (
    <span className={'sgMeter sg' + risk.level}>
      <span className="sgTrack">
        <i style={{ width: percent(risk) }} />
      </span>
      {percent(risk)}
    </span>
  )
}
function RiskLabel({ risk }: { risk: Risk }) {
  return <span className={'sgTag sg' + risk.level}>{risk.level}</span>
}
function Summary({ total, shown, show }: { total: number; shown: number; show: () => void }) {
  if (total <= pageSize) return null
  return (
    <footer className="sgFoot">
      <span aria-live="polite">
        {Math.min(total, shown)} of {total}
      </span>
      {total > shown && (
        <button type="button" className="btn" onClick={show}>
          Show more
        </button>
      )}
    </footer>
  )
}

export function Signals() {
  const { view, student, data, scope, setCourseId, risks, navigate } = useWorkspace()
  const isStudent = view === 'student'
  const personLabel = (s: Student) => (isStudent ? s.name : studentLabel(s, data.students))
  const params = new URLSearchParams(window.location.search)
  const [level, setLevel] = useState<string>(
    () => levels.find((v) => v === params.get('level')) || '',
  )
  const [studentId, setStudentId] = useState(() => signalId(params, 'student'))
  const [taskId, setTaskId] = useState(() => signalId(params, 'task'))
  const [focusId, setFocusId] = useState(() => focusedCourse(scope, params.get('focusCourse')))
  const focus = data.courses.find((c) => c.id === focusedCourse(scope, focusId))
  useEffect(() => {
    if (focusId && !focus) setFocusId('')
  }, [focusId, focus])
  const [status, setStatus] = useState(() => (taskId ? 'All' : 'Open'))
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('Highest risk')
  const [visible, showMore] = useListLimit(query, kind, status, level, taskId, studentId, focusId)
  const [info, setInfo] = useState(false)
  const [selected, setSelected] = useState('')
  const rows = useMemo(() => {
    const students = new Map(data.students.map((s) => [s.id, s]))
    const tasks = new Map(data.tasks.map((t) => [t.id, t]))
    const subjects = new Map(data.courses.map((c) => [c.id, c]))
    const grades = new Map(data.grades.map((g) => [keyFor(g), g]))
    return risks.flatMap((risk) => {
      if (isStudent && student?.id !== risk.studentId) return []
      const who = students.get(risk.studentId),
        task = tasks.get(risk.taskId)
      const subject = task && subjects.get(task.courseId)
      if (!who || !task || !subject || !isAssigned(who, task)) return []
      const id = keyFor(risk),
        grade = grades.get(id)
      const state = grade
        ? 'Graded'
        : data.completed[who.id]?.includes(task.id)
          ? 'Completed'
          : 'Open'
      const search = searchKey(
        [
          who.name,
          isStudent ? '' : who.email,
          task.title,
          task.kind,
          subject.code,
          subject.name,
        ].join(' '),
      )
      return [{ id, risk, who, task, subject, state, grade, search }]
    })
  }, [data, risks, isStudent, student?.id])
  const {
    student: studentFilter,
    task: taskFilter,
    blocked,
    outside,
  } = signalLink(data, scope, studentId, taskId, focus?.id ?? '', isStudent ? student : undefined)
  const clearLink = (...keys: ('student' | 'task' | 'focusCourse')[]) => {
    const url = new URL(window.location.href)
    for (const key of keys) {
      url.searchParams.delete(key)
      if (key === 'student') setStudentId(null)
      else if (key === 'task') setTaskId(null)
      else setFocusId('')
    }
    window.history.replaceState(window.history.state, '', url)
  }
  const needle = searchKey(query)
  const filtered = rows.filter(
    (row) =>
      includesCourse(scope, row.subject.id) &&
      (!focus || row.subject.id === focus.id) &&
      matchesStudent(scope, row.who) &&
      (studentId === null || row.who.id === studentId) &&
      (taskId === null || row.task.id === taskId) &&
      (status === 'All' || status === row.state) &&
      (!kind || row.task.kind === kind) &&
      row.search.includes(needle),
  )
  const matching = filtered
    .filter((row) => !level || row.risk.level === level)
    .sort((a, b) => {
      const openFirst = Number(b.state === 'Open') - Number(a.state === 'Open')
      const dueFirst = Date.parse(a.task.due) - Date.parse(b.task.due)
      const highFirst = b.risk.probability - a.risk.probability
      return (
        openFirst ||
        (sort === 'Due date' ? dueFirst || highFirst : highFirst || dueFirst) ||
        a.who.name.localeCompare(b.who.name)
      )
    })
  const chosen = matching.find((r) => r.id === selected)
  const shown = matching.slice(0, visible).map((r) => ({ ...r, label: personLabel(r.who) }))
  const reset = () => {
    setCourseId('all')
    setStatus('All')
    clearLink('student', 'task', 'focusCourse')
    setKind('')
    setLevel('')
    setQuery('')
  }
  const filterActive = !!(
    level ||
    query ||
    kind ||
    scope.ids.length ||
    studentFilter ||
    taskFilter ||
    status !== 'All'
  )
  const filters = (
    <div className="sgFilters">
      <SearchBox
        label={isStudent ? 'Search tasks' : 'Search students or tasks'}
        value={query}
        change={setQuery}
      />
      <CourseFilter className="sgCourseFilter" />
      <select aria-label="Task type" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="">All task types</option>
        {kinds.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <select aria-label="Task status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="Open">Open tasks</option>
        <option value="Completed">Completed</option>
        <option value="Graded">Graded</option>
        <option value="All">All tasks</option>
      </select>
    </div>
  )
  if (blocked) {
    const isPerson = blocked === 'student'
    return (
      <div className="sgPage">
        <div className="pageHead">
          <h1>Risk signals</h1>
        </div>
        <section className="panel sgPanel">
          {outside && filters}
          <div className="sgEmpty sgUnavailable" role="alert">
            <Inbox size={26} aria-hidden />
            <h2>{isPerson ? 'Student unavailable' : 'Task unavailable'}</h2>
            <span>
              {outside
                ? 'The selected courses or course focus exclude this ' + blocked + '.'
                : isPerson
                  ? 'This student link is invalid or the student is no longer available in this view.'
                  : 'This task link is invalid, the task was removed, or it is unavailable for this student.'}
            </span>
            <div className="actions">
              {outside ? (
                <button
                  className="btn primary"
                  onClick={() => {
                    clearLink('focusCourse')
                    setCourseId('all')
                  }}
                >
                  Clear course filters
                </button>
              ) : isPerson && !isStudent ? (
                <button className="btn primary" onClick={() => navigate('/students')}>
                  View students
                </button>
              ) : (
                <button className="btn primary" onClick={() => navigate('/')}>
                  Overview
                </button>
              )}
              <button className="btn" onClick={() => clearLink(blocked)}>
                {isPerson ? 'Clear student filter' : 'Clear task filter'}
              </button>
            </div>
          </div>
        </section>
      </div>
    )
  }
  return (
    <div className="sgPage">
      <div className="pageHead">
        <div>
          <h1>Risk signals</h1>
          <p>Estimated chance of scoring below 70% on each task.</p>
        </div>
        <button className="btn" onClick={() => setInfo(true)}>
          <Info size={17} /> How it works
        </button>
      </div>
      <section className="panel sgPanel">
        {filters}
        {(studentFilter || taskFilter || focus) && (
          <div className="sgChips">
            {focus && (
              <button onClick={() => clearLink('focusCourse')}>
                {focus.code}
                <X size={14} aria-label="Remove course focus" />
              </button>
            )}
            {studentFilter && (
              <button onClick={() => clearLink('student')}>
                {personLabel(studentFilter)}
                <X size={14} aria-label="Remove student filter" />
              </button>
            )}
            {taskFilter && (
              <button onClick={() => clearLink('task')}>
                {taskFilter.title}
                <X size={14} aria-label="Remove task filter" />
              </button>
            )}
          </div>
        )}
        <div className="sgLevels" role="group" aria-label="Filter by risk level">
          {levels.map((l) => {
            const n = filtered.filter((r) => r.risk.level === l).length
            return (
              <button
                key={l}
                className={'sg' + l}
                aria-pressed={level === l}
                onClick={() => setLevel(level === l ? '' : l)}
              >
                <span className="sgCount">{n}</span>
                <span>
                  <strong>{l}</strong>
                  <small>{bands[l]}</small>
                </span>
                {level === l && <Check size={17} aria-hidden />}
              </button>
            )
          })}
        </div>
        <div className="sgLine">
          <h2 aria-live="polite">
            {matching.length} {level && level.toLowerCase() + ' '}
            {matching.length === 1 ? 'signal' : 'signals'}
          </h2>
          {level && (
            <button className="sgLink" onClick={() => setLevel('')}>
              All levels
            </button>
          )}
          <select aria-label="Sort signals" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option>Highest risk</option>
            <option>Due date</option>
          </select>
        </div>
        {matching.length ? (
          <div className="tableWrap sgTable">
            <table>
              <thead>
                <tr>
                  {!isStudent && <th>Student</th>}
                  <th>Task</th>
                  <th>Due</th>
                  <th>Probability</th>
                  <th>Risk</th>
                  <th>
                    <span className="sgSr">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} onClick={() => setSelected(r.id)}>
                    {!isStudent && (
                      <td className="sgStudent">
                        <strong>{r.label}</strong>
                      </td>
                    )}
                    <td className="sgTask">
                      <strong>{r.task.title}</strong>
                      <small>
                        {r.subject.code} · {r.task.kind}
                        {r.state !== 'Open' && ' · ' + r.state}
                      </small>
                    </td>
                    <td className="sgDue">{dateLabel(r.task.due)}</td>
                    <td className="sgProbability">
                      <Meter risk={r.risk} />
                    </td>
                    <td className="sgBadge">
                      <RiskLabel risk={r.risk} />
                    </td>
                    <td className="sgOpen">
                      <button
                        className="sgLink"
                        onClick={() => setSelected(r.id)}
                        aria-label={'Details for ' + r.task.title + ', ' + r.label}
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            message={
              rows.length ? 'No tasks match these filters.' : 'No enrolled tasks to assess yet.'
            }
            reset={rows.length && filterActive ? reset : undefined}
          />
        )}
        <Summary total={matching.length} shown={visible} show={showMore} />
        <aside className="sgNote">
          <Activity size={17} />
          <span>
            Illustrative logistic regression trained on synthetic data. Use these estimates for
            study planning only.
            {status !== 'Open' && ' Past estimates are recalculated with the grades available now.'}
          </span>
        </aside>
      </section>
      {info && (
        <Modal title="How risk is estimated" onClose={() => setInfo(false)}>
          <div className="sgDetail">
            <p>{MODEL_INFO}</p>
            <div className="sgBreakdown">
              {levels.map((l) => (
                <div key={l}>
                  <span className={'sgTag sg' + l}>{l}</span>
                  <span>{bands[l]}</span>
                </div>
              ))}
            </div>
            <p>
              The model excludes the task’s own result. Early estimates rely more on general
              patterns because fewer grades are available. Corrections to earlier grades can change
              estimates for later tasks, including past ones.
            </p>
            <p>
              Use these signals to decide where a study session or conversation could help. A high
              estimate is not a grade.
            </p>
          </div>
        </Modal>
      )}
      {chosen && (
        <Modal title={chosen.task.title} onClose={() => setSelected('')}>
          <div className="sgDetail">
            <p>
              <strong>{personLabel(chosen.who)}</strong> · {chosen.subject.code} ·{' '}
              {chosen.task.kind}
            </p>
            <p>
              {chosen.state} · Due {dateLabel(chosen.task.due)}
              {chosen.grade && ' · Scored ' + score(chosen.grade, chosen.task) + '%'}
            </p>
            <div className="sgEstimate">
              <RiskLabel risk={chosen.risk} />
              <Meter risk={chosen.risk} />
              <p>Estimated chance of scoring below 70%</p>
            </div>
            <h3>What informed this estimate</h3>
            <ul>
              {chosen.risk.reasons.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
            <p className="sgFine">
              Based on {chosen.risk.priorCount} earlier course{' '}
              {chosen.risk.priorCount === 1 ? 'grade' : 'grades'}. This model uses synthetic
              training data and is for planning only.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => setSelected('')}>
                Close
              </button>
              {isStudent && chosen.state === 'Open' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    navigate('/planner?new=1&task=' + encodeURIComponent(chosen.task.id))
                  }
                >
                  <CalendarPlus size={17} /> Plan study time
                </button>
              )}
              {view === 'instructor' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    navigate(
                      '/gradebook?student=' +
                        encodeURIComponent(chosen.who.id) +
                        '&task=' +
                        encodeURIComponent(chosen.task.id),
                    )
                  }
                >
                  <FileText size={17} /> Gradebook
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function EmailStatus({ mail, task }: { mail: Mail; task?: Task }) {
  const { status } = mail
  const Icon = { sent: CheckCheck, queued: Clock3, failed: TriangleAlert, preview: MailIcon }[
    status
  ]
  const overdue = task && Date.parse(task.due) <= Date.now()
  const blocked = mail.retryBlocked || overdue
  return (
    <>
      <span className={'sgTag sg' + status}>
        <Icon size={14} aria-hidden />
        {status === 'preview' && blocked ? 'Preview only' : labels[status]}
      </span>
      {blocked && (status === 'preview' || status === 'failed') && (
        <small>{overdue ? 'Past due' : 'Delivery closed'}</small>
      )}
    </>
  )
}

export function Emails() {
  const {
    mail,
    data,
    scope,
    setCourseId,
    emailConfigured,
    save,
    busy,
    view,
    navigate,
    retryMail,
    risks,
  } = useWorkspace()
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [visible, showMore] = useListLimit(query, status)
  const [config, setConfig] = useState(false)
  const [confirm, setConfirm] = useState<'enable' | 'retry' | null>(null)
  if (view !== 'instructor')
    return <Empty message="Email controls are available in the instructor workspace." />
  const students = new Map(data.students.map((s) => [s.id, s]))
  const tasks = new Map(data.tasks.map((t) => [t.id, t]))
  const courses = new Map(data.courses.map((c) => [c.id, c]))
  const opted = data.students.filter((s) => s.emailOptIn && !s.demo && validEmail(s.email))
  const enabled = data.emailEnabled && emailConfigured
  const search = searchKey(query)
  const filtered = mail
    .flatMap((m) => {
      if (status && m.status !== status) return []
      const who = students.get(m.studentId)
      const task = tasks.get(m.taskId)
      if (!matchesMessage(scope, who, task)) return []
      const course = task && courses.get(task.courseId)
      const text = [m.to, m.subject, who?.name, task?.title, course?.code, course?.name].join(' ')
      return searchKey(text).includes(search) ? [{ m, who, task, course }] : []
    })
    .sort((a, b) => Date.parse(b.m.createdAt) - Date.parse(a.m.createdAt))
  const chosen = mail.find((m) => m.id === selected)
  const chosenTask = chosen && tasks.get(chosen.taskId)
  const pastDue = chosenTask && Date.parse(chosenTask.due) <= Date.now()
  const expired =
    chosen?.status === 'failed' && Date.now() - Date.parse(chosen.createdAt) >= 23 * 3600000
  const canRetry =
    !expired &&
    chosen &&
    chosen.status === 'failed' &&
    !chosen.retryBlocked &&
    chosenTask &&
    Date.parse(chosenTask.due) > Date.now() &&
    enabled &&
    opted.some((s) => s.id === chosen.studentId && s.email === chosen.to) &&
    !data.grades.some((g) => keyFor(g) === keyFor(chosen)) &&
    !data.completed[chosen.studentId]?.includes(chosen.taskId) &&
    risks.some((r) => keyFor(r) === keyFor(chosen) && r.level === 'High')
  const toggle = async (on: boolean) => {
    const ok = await save(
      (d) => {
        d.emailEnabled = on
      },
      on ? 'Automatic email enabled' : 'Email previews only',
    )
    if (ok) setConfirm(null)
  }
  return (
    <div className="sgPage">
      <div className="pageHead">
        <div>
          <h1>Risk emails</h1>
          <p>Review study reminders for open tasks with a high risk estimate.</p>
        </div>
        <button className="btn" onClick={() => setConfig(true)}>
          <Settings2 size={17} /> Delivery settings
        </button>
      </div>
      <section className="panel sgBanner">
        <div className="sgMailIcon">
          {enabled ? <MailCheck size={23} /> : <MailIcon size={23} />}
        </div>
        <div>
          <h2>{enabled ? 'Automatic email enabled' : 'Preview mode'}</h2>
          <p>
            {enabled
              ? 'Only opted-in students with real addresses can receive email.'
              : 'New messages stay in this workspace. No email is sent.'}
            {scope.ids.length > 0 && ' Delivery settings apply to all courses.'}
          </p>
        </div>
        <button
          className="btn"
          onClick={() => {
            setCourseId('all')
            navigate('/students')
          }}
        >
          <Users size={16} />
          {opted.length} opted in overall
        </button>
      </section>
      <section className="panel sgPanel">
        <div className="sgFilters">
          <SearchBox label="Search recipients or tasks" value={query} change={setQuery} />
          <CourseFilter className="sgCourseFilter" />
          <select
            aria-label="Delivery status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(labels).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {filtered.length ? (
          <div className="tableWrap sgTable sgOutbox">
            <table>
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Task</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th>
                    <span className="sgSr">Message</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, visible).map(({ m, who, task, course }) => (
                  <tr key={m.id} onClick={() => setSelected(m.id)}>
                    <td className="sgStudent">
                      <strong>{who?.name || 'Former student'}</strong>
                      <small>{m.to}</small>
                    </td>
                    <td className="sgTask">
                      {task?.title || 'Archived task'}
                      {course && (
                        <small>
                          {course.code} · {task?.kind}
                        </small>
                      )}
                    </td>
                    <td className="sgDue">{dateLabel(m.createdAt)}</td>
                    <td className="sgBadge">
                      <EmailStatus mail={m} task={task} />
                    </td>
                    <td className="sgOpen">
                      <button
                        className="sgLink"
                        aria-label={
                          'View message for ' + m.to + ', ' + (task?.title || 'Archived task')
                        }
                        onClick={() => setSelected(m.id)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            message={
              mail.length
                ? 'No messages match these filters.'
                : 'No messages yet. High signals for open tasks will appear here.'
            }
            reset={
              mail.length
                ? () => {
                    setCourseId('all')
                    setQuery('')
                    setStatus('')
                  }
                : undefined
            }
          />
        )}
        <Summary total={filtered.length} shown={visible} show={showMore} />
        <aside className="sgNote">
          <Info size={17} />
          On each save, Achieva checks open tasks with risk estimates of 60% or higher. Each student
          can receive one reminder per task before its deadline. Accepted means the provider
          accepted the email for delivery.
        </aside>
      </section>
      {config && !confirm && (
        <Modal title="Delivery settings" onClose={() => setConfig(false)}>
          <div className="sgDetail">
            <p>Delivery settings apply to all courses. Filters only change the message list.</p>
            <p>
              Only open tasks with a high risk estimate and a future deadline qualify for email.
              Past-due reminders are available for review only.
            </p>
            <h3>{emailConfigured ? 'Email provider configured' : 'Connect an email provider'}</h3>
            {!emailConfigured && (
              <p>
                Set <code>RESEND_API_KEY</code> and <code>ALERT_FROM</code> in your private site’s
                server environment. Use a verified sender address. Reload this page after
                configuration.
              </p>
            )}
            <p>
              Enable email only for students who have agreed to receive reminders. Manage consent in
              Students. Enabling delivery or adding consent can send eligible reminders immediately.
              Demo users and placeholder addresses remain in preview mode.
            </p>
            <p>
              Each save can send up to eight reminders. Check failed messages individually within 23
              hours. Emails include the task type and deadline and omit grades and risk scores.
            </p>
            <p className="sgFine">
              {opted.length} {opted.length === 1 ? 'student has' : 'students have'} opted in. The
              risk model uses synthetic data.
            </p>
            <div className="actions">
              <button className="btn" disabled={busy} onClick={() => setConfig(false)}>
                Close
              </button>
              {data.emailEnabled ? (
                <button className="btn" disabled={busy} onClick={() => toggle(false)}>
                  Disable email
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={busy || !emailConfigured || !opted.length}
                  onClick={() => setConfirm('enable')}
                >
                  Enable email
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {chosen && !confirm && (
        <Modal title="Message details" onClose={() => setSelected('')}>
          <div className="sgDetail">
            <EmailStatus mail={chosen} task={chosenTask} />
            <p>
              To {chosen.to} · {dateLabel(chosen.createdAt)}
            </p>
            <article className="sgMessage">
              <strong>{chosen.subject}</strong>
              <p>{chosen.body}</p>
            </article>
            {chosen.status === 'preview' && (
              <p className="sgFine">Preview only. No email has been sent.</p>
            )}
            {chosen.error && (
              <p role={chosen.status === 'failed' ? 'alert' : 'status'}>{chosen.error}</p>
            )}
            {pastDue &&
              !chosen.retryBlocked &&
              (chosen.status === 'failed' || chosen.status === 'preview') && (
                <p role="status">The task deadline has passed. Email delivery is closed.</p>
              )}
            {expired && !pastDue && !chosen.retryBlocked && (
              <p role="alert">
                The 23-hour retry window has ended. Check the provider’s delivery log before
                following up.
              </p>
            )}
            <div className="actions">
              <button className="btn" onClick={() => setSelected('')}>
                Close
              </button>
              {canRetry && (
                <button className="btn primary" disabled={busy} onClick={() => setConfirm('retry')}>
                  <RotateCw size={16} />
                  Retry
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {confirm && (
        <Modal
          title={confirm === 'enable' ? 'Enable automatic email?' : 'Retry this message?'}
          onClose={() => setConfirm(null)}
        >
          <div className="sgDetail">
            <p>
              {confirm === 'enable'
                ? 'Enabling delivery can immediately email opted-in students across all courses about open high-risk tasks with future deadlines. Future saves can also send email.'
                : canRetry
                  ? 'This will submit the message for delivery to ' + chosen.to + '.'
                  : 'This reminder is no longer eligible for delivery.'}
            </p>
            <div className="actions">
              <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || (confirm === 'retry' && !canRetry)}
                onClick={async () => {
                  if (confirm === 'enable') await toggle(true)
                  else if (!canRetry || !(Date.parse(chosenTask.due) > Date.now())) setConfirm(null)
                  else if (await retryMail(chosen.id)) setConfirm(null)
                }}
              >
                {confirm === 'enable' ? 'Enable and send' : 'Send again'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
