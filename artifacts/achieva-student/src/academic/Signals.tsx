import { deliveryCounts, deliveryExclusion, retryExpired } from './mail-policy'
import { useEffect, useMemo, useState, useLayoutEffect, useRef } from 'react'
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
import { MODEL_INFO, riskPercent } from './risk'
import { earned, RiskExplanation, SavedEstimate } from './RiskExplanation'
import { signalTaskLabels } from './signal-task-labels'
import { signalId, signalLink } from './signal-link'
import { CourseFilter } from './CourseFilter'
import { searchKey, studentLabel } from './student-identity'
import { includesCourse, matchesStudent, matchesMessage } from './course-scope'
import {
  dateLabel,
  isAssigned,
  kinds,
  type Risk,
  type Mail,
  type Student,
  type Task,
} from './types'
import { Modal, useWorkspace } from './workspace'
import { GradePicker } from './GradePicker'
import { SignalChoices } from './SignalChoices'
import { SignalSort } from './SignalSort'
import { sortSignals } from './signal-sort'
import './signals.css'

import {
  riskLevels as levels,
  readSignalList,
  riskURL,
  signalFocus,
  signalMatch,
  taskStates,
  type TaskState,
} from './signal-list'
const bands = { High: '60% or higher', Moderate: '30% to under 60%', Low: 'Under 30%' }
const labels = {
  preview: 'Preview',
  waiting: 'Waiting',
  queued: 'Queued',
  sent: 'Accepted',
  failed: 'Failed',
}
const pageSize = 12
const keyFor = (risk: Pick<Risk, 'studentId' | 'taskId'>) =>
  JSON.stringify([risk.studentId, risk.taskId])
const percent = (risk: Risk) => riskPercent(risk.probability)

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
        <i style={{ width: risk.probability * 100 + '%' }} />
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
  const taskLabel = useMemo(
    () => signalTaskLabels(data.tasks, data.courses),
    [data.tasks, data.courses],
  )
  const params = new URLSearchParams(window.location.search)
  const viewer = isStudent ? 'student-' + student?.id : view
  const [initial] = useState(() => readSignalList(params, history.state?.riskList, viewer))
  const [level, setLevel] = useState(initial.level)
  const [students, setStudents] = useState(initial.students)
  const [studentId, setStudentId] = useState(() => signalId(params, 'student'))
  const [taskId, setTaskId] = useState(() => signalId(params, 'task'))
  const [focusId, setFocusId] = useState<string | null>(() => {
    const ids = params.getAll('focusCourse')
    return ids.length > 1 ? '' : (ids[0] ?? null)
  })
  const focus = data.courses.find((c) => c.id === focusId)
  const unavailable = signalFocus(
    focusId,
    data.courses.filter((c) => !isStudent || student?.courseIds.includes(c.id)).map((c) => c.id),
    scope,
  ).outside
  const [status, setStatus] = useState(initial.status)
  const [kind, setKind] = useState(initial.kind)
  const [query, setQuery] = useState(initial.query)
  const [sort, setSort] = useState(initial.sort)
  const [openFirst, setOpenFirst] = useState(initial.openFirst)
  const scopeKey = JSON.stringify([scope.match, scope.ids])
  const filterKey = JSON.stringify([
    scopeKey,
    query,
    students,
    kind,
    status,
    level,
    taskId,
    studentId,
    focusId,
  ])
  const [page, setPage] = useState(() => ({
    key: filterKey,
    limit: initial.scopeKey === scopeKey ? initial.limit : pageSize,
  }))
  const visible = page.key === filterKey ? page.limit : pageSize
  const showMore = () => setPage({ key: filterKey, limit: visible + pageSize })
  const scroll = useRef(initial.scopeKey === scopeKey ? initial.scroll : 0)
  useLayoutEffect(() => {
    if (page.key !== filterKey) {
      scroll.current = 0
      setPage({ key: filterKey, limit: pageSize })
    }
  }, [filterKey, page.key])
  useLayoutEffect(() => {
    if (scroll.current) window.scrollTo(0, scroll.current)
    const remember = () => {
      if (history.state?.riskList?.viewer === viewer)
        history.replaceState(
          { ...history.state, riskList: { ...history.state.riskList, scroll: window.scrollY } },
          '',
        )
    }
    window.addEventListener('pagehide', remember)
    return () => window.removeEventListener('pagehide', remember)
  }, [])
  useLayoutEffect(() => {
    const riskList = {
      viewer,
      scopeKey,
      query,
      students,
      kind,
      status,
      sort,
      openFirst,
      limit: visible,
      scroll: scroll.current,
    }
    const url = riskURL(window.location.href, level, focusId === null)
    history.replaceState({ ...history.state, riskList }, '', url)
  }, [
    viewer,
    scopeKey,
    query,
    students,
    kind,
    status,
    sort,
    openFirst,
    visible,
    level,
    focusId,
    studentId,
    taskId,
  ])
  const follow = (path: string) => {
    history.replaceState(
      { ...history.state, riskList: { ...history.state.riskList, scroll: window.scrollY } },
      '',
    )
    navigate(path)
  }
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
      const state: TaskState = grade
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
      else setFocusId(null)
    }
    window.history.replaceState(window.history.state, '', url)
  }
  const needle = searchKey(query)
  const studentOptions = useMemo(() => {
    if (isStudent || studentId !== null) return []
    const ids = new Set(
      rows
        .filter(
          (r) =>
            includesCourse(scope, r.subject.id) &&
            (!focus || r.subject.id === focus.id) &&
            matchesStudent(scope, r.who) &&
            (taskId === null || taskId === r.task.id),
        )
        .map((r) => r.who.id),
    )
    return data.students
      .filter((s) => ids.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, detail: s.email }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.detail.localeCompare(b.detail))
  }, [isStudent, studentId, rows, scope, focus, taskId, data.students])
  const selectedStudents = new Set(students)
  const missing = students.length - studentOptions.filter((o) => selectedStudents.has(o.id)).length
  const filtered = rows.filter(
    (row) =>
      includesCourse(scope, row.subject.id) &&
      (!focus || row.subject.id === focus.id) &&
      matchesStudent(scope, row.who) &&
      (studentId === null || row.who.id === studentId) &&
      (taskId === null || row.task.id === taskId) &&
      signalMatch(row.who.id, row.task.kind, row.state, selectedStudents, kind, status) &&
      row.search.includes(needle),
  )
  const matching = sortSignals(
    filtered.filter((row) => !level.length || level.includes(row.risk.level)),
    sort,
    openFirst,
  )
  const chosen = matching.find((r) => r.id === selected)
  const shown = matching.slice(0, visible).map((r) => ({ ...r, label: personLabel(r.who) }))
  const reset = () => {
    setStatus(['Open'])
    setSort('Highest risk')
    setOpenFirst(true)
    clearLink('student', 'task', 'focusCourse')
    setStudents([])
    setKind([])
    setLevel([])
    setQuery('')
  }
  const justOpen = status.length === 1 && status[0] === 'Open'
  const filterActive = !!(
    level.length ||
    query ||
    kind.length ||
    students.length ||
    focus ||
    studentFilter ||
    taskFilter ||
    !justOpen ||
    !openFirst ||
    sort !== 'Highest risk'
  )
  // Keep the same filter row in the same React position while a checkbox
  // temporarily excludes a linked course, student or task. The picker must
  // stay open, but no signal rows or actions are available until it matches.
  const title = (
    <div>
      <h1>Risk signals</h1>
      <p>Estimated chance of scoring below 70% on each task.</p>
    </div>
  )
  const filters = (
    <div className="sgFilters sgRiskFilters">
      <SearchBox
        label={isStudent ? 'Search tasks' : 'Search students or tasks'}
        value={query}
        change={setQuery}
      />
      <CourseFilter className="sgCourseFilter" />
      {!isStudent && studentId === null && (
        <GradePicker
          kind="student"
          options={studentOptions}
          selected={students}
          change={setStudents}
        />
      )}
      <SignalChoices label="Task type" options={kinds} selected={kind} change={setKind} />
      <SignalChoices
        label="Task status"
        options={taskStates}
        selected={status}
        change={setStatus}
      />
    </div>
  )
  if (unavailable)
    return (
      <div className="sgPage">
        <div className="pageHead">{title}</div>
        <section className="panel sgPanel">
          {filters}
          <div className="sgEmpty sgUnavailable" role="alert">
            <Inbox size={26} aria-hidden />
            <h2>Course focus unavailable</h2>
            <span>
              The linked course is outside your current selection or no longer available. Choose the
              course above or remove this focus to see your current selection.
            </span>
            <button className="btn" onClick={() => clearLink('focusCourse')}>
              Remove course focus
            </button>
          </div>
        </section>
      </div>
    )
  if (blocked) {
    const isPerson = blocked === 'student'
    return (
      <div className="sgPage">
        <div className="pageHead">{title}</div>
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
        {title}
        <button className="btn" onClick={() => setInfo(true)}>
          <Info size={17} /> How it works
        </button>
      </div>
      <section className="panel sgPanel">
        {filters}
        {missing > 0 && (
          <div role="status" className="sgMissing">
            <span>
              {missing} selected {missing === 1 ? 'student is' : 'students are'} unavailable for
              this selection.
            </span>
            <button
              type="button"
              className="sgLink"
              onClick={() =>
                setStudents(
                  studentOptions.filter((o) => selectedStudents.has(o.id)).map((o) => o.id),
                )
              }
            >
              {missing === students.length ? 'Clear student filter' : 'Remove unavailable'}
            </button>
          </div>
        )}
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
                {taskLabel(taskFilter).qualifier}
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
                aria-pressed={level.includes(l)}
                onClick={() =>
                  setLevel(level.includes(l) ? level.filter((v) => v !== l) : [...level, l])
                }
              >
                <span className="sgCount">{n}</span>
                <span>
                  <strong>{l}</strong>
                  <small>{bands[l]}</small>
                </span>
                {level.includes(l) && <Check size={17} aria-hidden />}
              </button>
            )
          })}
        </div>
        <div className="sgLine">
          <h2 aria-live="polite">
            {matching.length} {level.length === 1 && level[0].toLowerCase() + ' '}
            {matching.length === 1 ? 'signal' : 'signals'}
          </h2>
          {level.length > 0 && (
            <button className="sgLink" onClick={() => setLevel([])}>
              All levels
            </button>
          )}
          {filterActive && (
            <button className="sgLink" onClick={reset}>
              Clear risk filters
            </button>
          )}
          <div className="sgOrder">
            <label className="sgOpenFirst">
              <input
                type="checkbox"
                checked={openFirst}
                onChange={(e) => setOpenFirst(e.target.checked)}
              />
              Open first
            </label>
            <SignalSort value={sort} change={setSort} personal={isStudent} openFirst={openFirst} />
          </div>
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
                        {taskLabel(r.task).course} · {r.task.kind}
                        {r.state !== 'Open' && ' · ' + r.state}
                        {r.state === 'Open' &&
                          Date.parse(r.task.due) <= Date.now() &&
                          ' · Past due'}
                        {r.risk.priorCount < 3 && ' · Limited history'}
                      </small>
                    </td>
                    <td className="sgDue">{taskLabel(r.task).due}</td>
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
                        aria-label={
                          'Details for ' +
                          r.task.title +
                          ', ' +
                          r.label +
                          taskLabel(r.task).qualifier
                        }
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
              !rows.length
                ? 'No enrolled tasks to assess yet.'
                : justOpen && !filterActive
                  ? 'No open tasks here. Choose All tasks to include completed and graded work.'
                  : 'No tasks match these filters.'
            }
          />
        )}
        {!matching.length && scope.ids.length > 0 && (
          <div className="sgReset">
            <button className="btn" onClick={() => setCourseId('all')}>
              Reset all courses
            </button>
            <small>Changes the course selection across this view.</small>
          </div>
        )}
        <Summary total={matching.length} shown={visible} show={showMore} />
        <aside className="sgNote">
          <Activity size={17} />
          <span>
            Illustrative logistic regression trained on synthetic data. Use these estimates for
            study planning only.
            {!justOpen &&
              ' Past tasks show current estimates. Details shows the estimate saved at first grade entry when available.'}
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
              <strong>How to read a signal.</strong> A 60% estimate means the model puts the chance
              of a score below 70% at 60%. A score of exactly 70% meets the target. The bands use
              unrounded probabilities. Only open High tasks can prompt a risk check-in.
            </p>
            <p>
              <strong>Grade history.</strong> Each recorded percentage in this course counts equally
              if its deadline has passed and is earlier than the target. A zero counts. A missing
              grade and the target’s own score are excluded.
            </p>
            <p>
              <strong>Limited history.</strong> The model includes one assumed score of 80% to
              steady early estimates. With fewer than three real grades, the history is limited.
              Each recorded grade allows the model to count up to 10 more points of shortfall below
              70%, up to 30 points in total.
            </p>
            <p>
              <strong>Recent change.</strong> The latest graded deadline is compared with earlier
              grades. Tasks due at the same time are averaged together. Two different graded
              deadlines are needed for a trend.
            </p>
            <p>
              <strong>Workload.</strong> Up to three other open tasks due within 72 hours before or
              after this deadline count across all enrolled courses, even when a course filter hides
              them.
            </p>
            <p>
              Open <strong>Details → Show calculation</strong> for the numbers. Past tasks use
              current records, so corrections and completion can change an estimate. Use the result
              to guide a conversation or study plan.
            </p>
          </div>
        </Modal>
      )}
      {chosen && (
        <Modal title={chosen.task.title} onClose={() => setSelected('')}>
          <div className="sgDetail">
            <p>
              <strong>{personLabel(chosen.who)}</strong> · {taskLabel(chosen.task).course} ·{' '}
              {chosen.task.kind}
            </p>
            <p>
              {chosen.state} · Due {taskLabel(chosen.task).due}
              {chosen.grade && ' · Scored ' + earned(chosen.grade, chosen.task)}
            </p>
            <div className="sgEstimate">
              <RiskLabel risk={chosen.risk} />
              <Meter risk={chosen.risk} />
              <p>
                {chosen.state === 'Open'
                  ? 'Estimated chance of scoring below 70%'
                  : 'Recalculated chance of scoring below 70% using current records'}
              </p>
            </div>
            {chosen.state === 'Open' && Date.parse(chosen.task.due) <= Date.now() && (
              <p className="sgFine">
                <strong>Past due.</strong> Follow up directly. Achieva won’t email a reminder after
                the deadline.
              </p>
            )}
            {chosen.grade && <SavedEstimate grade={chosen.grade} />}
            <h3>What informed this estimate</h3>
            {chosen.risk.priorCount < 3 && (
              <p className="sgFine">
                <strong>Limited history.</strong> Fewer than three earlier scores are available.
                Review the student’s work before drawing conclusions.
              </p>
            )}
            <ul>
              {chosen.risk.reasons.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
            <RiskExplanation risk={chosen.risk} />
            <p className="sgFine">
              This model uses synthetic training data and is for planning only.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => setSelected('')}>
                Close
              </button>
              {isStudent && chosen.state === 'Open' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    follow('/planner?new=1&task=' + encodeURIComponent(chosen.task.id))
                  }
                >
                  <CalendarPlus size={17} /> Plan study time
                </button>
              )}
              {view === 'instructor' && (
                <button
                  className="btn primary"
                  onClick={() =>
                    follow(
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
  const Icon = {
    sent: CheckCheck,
    queued: Clock3,
    waiting: Clock3,
    failed: TriangleAlert,
    preview: MailIcon,
  }[status]
  const overdue = task && Date.parse(task.due) <= Date.now()
  const blocked = mail.retryBlocked || overdue
  return (
    <>
      <span className={'sgTag sg' + (status === 'waiting' ? 'queued' : status)}>
        <Icon size={14} aria-hidden />
        {status === 'preview' && blocked ? 'Preview only' : labels[status]}
      </span>
      {blocked && status !== 'sent' && status !== 'queued' && (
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
  const { optedIn, eligible } = deliveryCounts(data.students)
  const canEnable = emailConfigured && eligible > 0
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
  const recipient = chosen && students.get(chosen.studentId)
  const exclusion = recipient && deliveryExclusion(recipient)
  const expired = chosen && retryExpired(chosen, Date.now())
  const waiting = chosen?.status === 'waiting'
  const canSubmit =
    !expired &&
    chosen &&
    (waiting || chosen.status === 'failed') &&
    !chosen.retryBlocked &&
    chosenTask &&
    Date.parse(chosenTask.due) > Date.now() &&
    enabled &&
    recipient &&
    !exclusion &&
    recipient.email === chosen.to &&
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
          <p>
            {eligible} {eligible === 1 ? 'eligible recipient' : 'eligible recipients'} across all
            courses.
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
          {optedIn} opted in overall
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
              Each save can send up to eight reminders. Review additional reminders under Waiting
              and send them individually. The 23-hour retry window starts with the first attempt.
              Emails include the task type and deadline and omit grades and risk scores.
            </p>
            <p className="sgFine">
              {optedIn} opted in · {eligible} eligible across all courses. The risk model uses
              synthetic data.
            </p>
            {eligible === 0 && (
              <p>Record consent for a student with a valid, non-placeholder address in Students.</p>
            )}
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
                  disabled={busy || !canEnable}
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
            {waiting && !pastDue && !chosen.retryBlocked && (
              <p role="status">
                This reminder exceeded the eight-message limit. It has never been sent. Review it
                here before its deadline.
                {!enabled && !exclusion && ' Enable email in Delivery settings to send it.'}
              </p>
            )}
            {exclusion && chosen.status !== 'sent' && chosen.status !== 'queued' && (
              <p className="sgFine">{exclusion}</p>
            )}
            {chosen.error && (
              <p role={chosen.status === 'failed' ? 'alert' : 'status'}>{chosen.error}</p>
            )}
            {pastDue &&
              !chosen.retryBlocked &&
              (waiting || chosen.status === 'failed' || chosen.status === 'preview') && (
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
              {canSubmit && (
                <button className="btn primary" disabled={busy} onClick={() => setConfirm('retry')}>
                  {waiting ? <MailIcon size={16} /> : <RotateCw size={16} />}
                  {waiting ? 'Review and send' : 'Retry'}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {confirm && (
        <Modal
          title={
            confirm === 'enable'
              ? 'Enable automatic email?'
              : waiting
                ? 'Send this reminder?'
                : 'Retry this message?'
          }
          onClose={() => setConfirm(null)}
        >
          <div className="sgDetail">
            <p>
              {confirm === 'enable'
                ? 'Enabling delivery can immediately email opted-in students across all courses about open high-risk tasks with future deadlines. Future saves can also send email.'
                : canSubmit
                  ? 'This will submit the message for delivery to ' + chosen.to + '.'
                  : 'This reminder is no longer eligible for delivery.'}
            </p>
            <div className="actions">
              <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || (confirm === 'enable' ? !canEnable : !canSubmit)}
                onClick={async () => {
                  if (confirm === 'enable') {
                    if (canEnable) await toggle(true)
                  } else if (
                    !canSubmit ||
                    Date.parse(chosenTask.due) <= Date.now() ||
                    retryExpired(chosen, Date.now())
                  ) {
                    setConfirm(null)
                  } else if (await retryMail(chosen.id)) setConfirm(null)
                }}
              >
                {confirm === 'enable'
                  ? 'Enable and send'
                  : waiting
                    ? 'Send reminder'
                    : 'Send again'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
