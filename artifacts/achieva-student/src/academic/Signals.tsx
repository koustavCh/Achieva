import {
  mailLabels as labels,
  listMail,
  mailRows,
  emptyFilters,
  readMailList,
  receiptCourse,
} from './mail-list'
import { PrivateInbox } from './PrivateInbox'
import { MailSettings } from './MailSettings'
import { MailReview, deliveryBlock, pauseAdvice, providerPause } from './MailReview'
import { MailTemplateEditor } from './MailTemplateEditor'
import { MailPickers, MailSort } from './MailFilters'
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
import { deviceZone, taskQualifier } from './task-details'
import { hasCourseQualifier, matchesCourseQuery } from './course-identity'
import { searchTask, taskTerms } from './workspace-navigation'
import {
  deadlineOptions,
  matchesDeadline,
  readDeadline,
  urgencyLabels,
  urgencyRank,
} from './signal-deadline'
import { signalTaskLabels } from './signal-task-labels'
import { signalId, signalLink } from './signal-link'
import { listViewer } from './profile-client'
import { CourseFilter } from './CourseFilter'
import { searchKey, studentLabel } from './student-identity'
import { includesCourse, matchesStudent } from './course-scope'
import {
  dateLabel,
  isAssigned,
  kinds,
  localInput,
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

// Newly displayed rows precede the paging button. Follow only an explicit
// request for more results, never a filter reset or restored history entry.
function useMoreRows(visible: number, append: () => void) {
  const body = useRef<HTMLTableSectionElement>(null)
  const next = useRef<number | null>(null)
  useLayoutEffect(() => {
    const index = next.current
    next.current = null
    if (index !== null && index < visible)
      body.current?.rows[index]?.querySelector<HTMLElement>('input:enabled, button:enabled')?.focus()
  }, [visible])
  function showMore() {
    next.current = visible
    append()
  }
  return [body, showMore] as const
}

function SearchBox({
  value,
  label,
  placeholder,
  change,
}: {
  value: string
  label: string
  placeholder?: string
  change: (next: string) => void
}) {
  return (
    <label className="sgSearch">
      <Search size={17} aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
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
  const { profile, view, student, data, scope, setCourseId, risks, navigate } = useWorkspace()
  const isStudent = view === 'student'
  const personLabel = (s: Student) => (isStudent ? s.name : studentLabel(s, data.students))
  const zone = deviceZone()
  const taskLabel = useMemo(
    () => signalTaskLabels(data.tasks, data.courses, true),
    [data.tasks, data.courses, zone],
  )
  const params = new URLSearchParams(window.location.search)
  const viewer = listViewer(profile, view, student?.id)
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
  const scopeKey = JSON.stringify([scope.match, scope.ids])
  // Only the originating Student visit can temporarily show an enrolled course
  // outside the shared filter. A pasted link still requires a matching selection.
  const temporary = !!focus && initial.temporaryCourse === focus.id && initial.scopeKey === scopeKey
  const riskScope = temporary ? { ids: [focus.id], match: 'any' as const } : scope
  const unavailable = signalFocus(
    focusId,
    data.courses.filter((c) => !isStudent || student?.courseIds.includes(c.id)).map((c) => c.id),
    riskScope,
  ).outside
  const [status, setStatus] = useState(initial.status)
  const [deadline, setDeadline] = useState(initial.deadline)
  const includesOpen = !status.length || status.includes('Open')
  const now = Date.now()
  const [kind, setKind] = useState(initial.kind)
  const [query, setQuery] = useState(initial.query)
  const [sort, setSort] = useState(initial.sort)
  const [openFirst, setOpenFirst] = useState(initial.openFirst)
  const filterKey = JSON.stringify([
    scopeKey,
    query,
    students,
    kind,
    status,
    deadline,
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
  const [body, showMore] = useMoreRows(visible, () =>
    setPage({ key: filterKey, limit: visible + pageSize }),
  )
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
      temporaryCourse: temporary ? focusId : null,
      query,
      students,
      kind,
      status,
      deadline,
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
    temporary,
    query,
    students,
    kind,
    status,
    deadline,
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
      const search = isStudent
        ? searchTask(task, data.tasks, [task.kind, taskLabel(task).course, subject.name].join(' '))
            .keywords
        : searchKey(
            [
              who.name,
              who.email,
              task.title,
              task.kind,
              subject.code,
              subject.name,
              taskLabel(task).due.match(/Ref \S+$/)?.[0],
            ].join(' '),
          )
      return [{ id, risk, who, task, subject, state, grade, search }]
    })
  }, [data, risks, isStudent, student?.id, taskLabel])
  const {
    student: studentFilter,
    task: taskFilter,
    blocked,
    outside,
  } = signalLink(data, riskScope, studentId, taskId, focus?.id ?? '', isStudent ? student : undefined)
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
  const terms = taskTerms(query)
  const structured = hasCourseQualifier(needle)
  // Keep the existing Instructor name and email search, and also accept a
  // pasted deadline in the same format shown in the table and Details.
  const copiedDeadline = /\b[a-z]{3}-\d{2}\b|\b\d{2}:\d{2}(?:am|pm)\b/.test(terms)
  const localDay = /^\d{4}-\d{2}-\d{2}$/.test(terms)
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
  const availableRows = rows.filter(
    (row) =>
      includesCourse(riskScope, row.subject.id) &&
      (!focus || row.subject.id === focus.id) &&
      matchesStudent(riskScope, row.who) &&
      (studentId === null || row.who.id === studentId) &&
      (taskId === null || row.task.id === taskId),
  )
  const filtered = availableRows.filter(
    (row) =>
      signalMatch(row.who.id, row.task.kind, row.state, selectedStudents, kind, status) &&
      (deadline === 'all' ||
        matchesDeadline(Date.parse(row.task.due), row.state === 'Open', now, deadline)) &&
      (isStudent
        ? matchesCourseQuery(row.subject, terms, row.search, taskTerms(row.task.title))
        : structured
          ? matchesCourseQuery(row.subject, needle, row.search, row.task.title)
          : row.search.includes(needle) ||
            (localDay && localInput(new Date(row.task.due)).startsWith(terms)) ||
            (copiedDeadline && taskTerms(taskLabel(row.task).due).includes(terms))),
  )
  const matching = sortSignals(
    filtered.filter((row) => !level.length || level.includes(row.risk.level)),
    sort,
    openFirst,
    now,
  )
  // Keep a read-only dialog on this exact assignment as grades and deadlines
  // change, even if the new status or probability drops it from the list.
  const chosen = availableRows.find((r) => r.id === selected)
  const changedFilter = !!chosen && !filtered.includes(chosen)
  const moved = !!chosen && !changedFilter && level.length > 0 && !level.includes(chosen.risk.level)
  useLayoutEffect(() => {
    if (selected && !chosen) setSelected('')
  }, [selected, chosen])
  const shown = matching.slice(0, visible).map((r) => ({ ...r, label: personLabel(r.who) }))
  const reset = () => {
    setStatus(['Open'])
    setDeadline('all')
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
    deadline !== 'all' ||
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
        placeholder={isStudent ? 'Task, course or date' : undefined}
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
        change={(next) => {
          if (next.length && !next.includes('Open')) setDeadline('all')
          setStatus(next)
        }}
      />
      {isStudent && (
        <select
          className="sgDeadline"
          aria-label="Deadline"
          value={deadline}
          disabled={!includesOpen}
          title={
            includesOpen ? 'Filter open tasks by deadline' : 'Include Open in Task status first'
          }
          onChange={(e) => setDeadline(readDeadline(e.target.value))}
        >
          {Object.entries(deadlineOptions).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      )}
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
            {temporary && <small>Remove this focus to return to your selected courses.</small>}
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
            {sort !== 'Deadline urgency' && (
              <label className="sgOpenFirst">
                <input
                  type="checkbox"
                  checked={openFirst}
                  onChange={(e) => setOpenFirst(e.target.checked)}
                />
                Open first
              </label>
            )}
            <SignalSort value={sort} change={setSort} personal={isStudent} openFirst={openFirst} />
          </div>
        </div>
        {isStudent && (deadline !== 'all' || sort === 'Deadline urgency' || !includesOpen) && (
          <p className="sgTiming">
            {!includesOpen && 'Include Open in Task status to filter by deadline. '}
            {deadline !== 'all' && 'Deadline filters show open tasks only. '}
            {sort === 'Deadline urgency' &&
              includesOpen &&
              'Past due first, then tasks due within 24 hours, 48 hours, 7 days and later. Higher risk comes first in each group.'}
            {sort === 'Deadline urgency' &&
              includesOpen &&
              !justOpen &&
              deadline === 'all' &&
              ' Closed tasks come last.'}
            {sort === 'Deadline urgency' && !includesOpen && 'Closed tasks are ordered by risk.'}
          </p>
        )}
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
              <tbody ref={body}>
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
                          !isStudent &&
                          Date.parse(r.task.due) <= now &&
                          ' · Past due'}
                        {r.risk.priorCount < 3 && ' · Limited history'}
                      </small>
                    </td>
                    <td className="sgDue">
                      {taskLabel(r.task).due}
                      {isStudent && r.state === 'Open' && (
                        <small className={Date.parse(r.task.due) <= now ? 'sgLate' : 'sgWindow'}>
                          {urgencyLabels[urgencyRank(Date.parse(r.task.due), true, now)]}
                        </small>
                      )}
                    </td>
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
                : isStudent &&
                    deadline === 'all' &&
                    justOpen &&
                    level.length === 1 &&
                    !query &&
                    !kind.length &&
                    !focus &&
                    !taskFilter
                  ? 'No open tasks at ' +
                    level[0].toLowerCase() +
                    ' risk in these courses. Choose All levels to review other open tasks.'
                  : justOpen && !filterActive
                    ? 'No open tasks here. Choose All tasks to include completed and graded work.'
                    : 'No tasks match these filters.'
            }
          />
        )}
        {(!matching.length || isStudent) && scope.ids.length > 0 && (
          <div className="sgReset">
            <button
              className="btn"
              onClick={() => {
                if (isStudent) clearLink('focusCourse')
                setCourseId('all')
              }}
            >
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
        <Modal refreshSafe title="How risk is estimated" onClose={() => setInfo(false)}>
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
            {isStudent && (
              <p>
                <strong>Timing.</strong> A deadline filter changes which tasks appear. Sorting by
                urgency puts past-due work first. Neither changes a probability or triggers an
                email.
              </p>
            )}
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
              them. Study hours and weekly goals do not affect risk. Completing a study session
              leaves the task open. Marking the task complete or grading it removes it from nearby
              tasks’ workload counts.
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
        <Modal refreshSafe title={chosen.task.title} onClose={() => setSelected('')}>
          <div className="sgDetail">
            <div className="sgTaskContext">
              <p>
                <strong>{personLabel(chosen.who)}</strong> · {taskLabel(chosen.task).course} ·{' '}
                {chosen.task.kind}
              </p>
              <p>
                {chosen.state} · Due {taskLabel(chosen.task).due}
                {chosen.grade && (
                  <strong>{' · Scored ' + earned(chosen.grade, chosen.task)}</strong>
                )}
              </p>
            </div>
            {changedFilter && (
              <p role="status" className="sgFine">
                This task has changed and no longer matches your filters. Its current status is{' '}
                {chosen.state}.
              </p>
            )}
            {moved && (
              <p role="status" className="sgFine">
                The updated estimate is {chosen.risk.level}. This task is now outside the selected
                risk levels.
              </p>
            )}
            <div className="sgEstimate">
              <RiskLabel risk={chosen.risk} />
              <Meter risk={chosen.risk} />
              <p>
                <strong>
                  {chosen.state === 'Open'
                    ? 'Estimated chance of scoring below 70%'
                    : 'Recalculated chance of scoring below 70% using current records'}
                </strong>
                <br />
                {chosen.grade
                  ? 'The actual score appears above. This calculation excludes that score.'
                  : 'This percentage measures risk. A score of exactly 70% meets the target.'}
              </p>
            </div>
            {chosen.state === 'Open' && Date.parse(chosen.task.due) <= now && (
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
                {isStudent
                  ? 'Your estimate relies more on the assumed score of 80%.'
                  : 'Review the student’s work before drawing conclusions.'}
              </p>
            )}
            <ul className="sgFactors">
              {chosen.risk.reasons.slice(0, 3).map((reason, i) => (
                <li key={i}>
                  <strong>{['Earlier grades', 'Recent grades', 'Other open work'][i]}</strong>
                  <span>
                    {reason}
                    {i === 2 && ' Includes other courses, even when filtered out.'}
                  </span>
                </li>
              ))}
              <li>
                <strong>Task type</strong>
                <span>
                  {chosen.task.kind} ·{' '}
                  {chosen.risk.factors.kindTerm === 0
                    ? 'No task type adjustment.'
                    : chosen.risk.factors.kindTerm > 0
                      ? 'Higher estimated risk than a quiz with the same grades and workload.'
                      : 'Lower estimated risk than a quiz with the same grades and workload.'}
                </span>
              </li>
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

function EmailStatus({ mail, task, now }: { mail: Mail; task?: Task; now: number }) {
  const { teamRecipient } = useWorkspace()
  const { status } = mail
  const Icon = {
    sent: CheckCheck,
    queued: Clock3,
    waiting: Clock3,
    failed: TriangleAlert,
    preview: MailIcon,
  }[status]
  const overdue = task && Date.parse(task.due) <= now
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
      {!blocked && !retryExpired(mail, now) && providerPause(mail, now) && (
        <small>{teamRecipient ? 'Sending limit' : 'Provider limit'}</small>
      )}
    </>
  )
}

export function Emails({ reminderRequest = 0 }: { reminderRequest?: number } = {}) {
  const {
    mail,
    data,
    scope,
    setCourseId,
    emailConfigured,
    version,
    busy,
    view,
    navigate,
    retryMail,
    risks,
  } = useWorkspace()
  const [inboxOpen, setInboxOpen] = useState(() => history.state?.emailView === 'inbox')
  const [visited, setVisited] = useState(inboxOpen)
  function showInbox(open: boolean) {
    if (open) setVisited(true)
    setInboxOpen(open)
    history.replaceState({ ...history.state, emailView: open ? 'inbox' : 'reminders' }, '')
  }
  const lastRequest = useRef(reminderRequest)
  useLayoutEffect(() => {
    if (lastRequest.current === reminderRequest) return
    lastRequest.current = reminderRequest
    showInbox(false)
  }, [reminderRequest])
  const [initial] = useState(() => readMailList(history.state?.mailList))
  const [filters, setFilters] = useState(initial.filters)
  const update = (patch: Partial<typeof emptyFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const [order, setOrder] = useState(initial.order)
  useLayoutEffect(() => {
    if (view === 'instructor')
      history.replaceState({ ...history.state, mailList: { filters, order } }, '')
  }, [view, filters, order])
  const [selected, setSelected] = useState('')
  const [visible, append] = useListLimit(JSON.stringify(filters), JSON.stringify(order))
  const [body, showMore] = useMoreRows(visible, append)
  const restricted = !!scope.ids.length || Object.values(filters).some((v) => v.length > 0)
  const clear = () => {
    setFilters(emptyFilters)
    setCourseId('all')
  }
  const [editingTemplate, setEditingTemplate] = useState(false)
  const [config, setConfig] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [review, setReview] = useState<Mail[] | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const selectionKey = JSON.stringify([scope, filters, order, version])
  useLayoutEffect(() => {
    setChecked([])
    setReview(null)
  }, [selectionKey])
  if (view !== 'instructor')
    return <Empty message="Email controls are available in the instructor workspace." />
  const students = new Map(data.students.map((s) => [s.id, s]))
  const tasks = new Map(data.tasks.map((t) => [t.id, t]))
  const courses = new Map(data.courses.map((c) => [c.id, c]))
  const { optedIn, eligible } = deliveryCounts(data.students, data.courses)

  const enabled = data.emailEnabled && emailConfigured
  const scoped = mailRows(mail, students, tasks, courses, scope)
  const filtered = listMail(scoped, filters, order)
  const currentDetail = (task?: Task) => (task ? taskQualifier(task, data.tasks) : '')
  const now = Date.now()
  const chosen = mail.find((m) => m.id === selected)
  const chosenTask = chosen && tasks.get(chosen.taskId)
  const pastDue = chosenTask && Date.parse(chosenTask.due) <= now
  const recipient = chosen && students.get(chosen.studentId)
  const exclusion = recipient && deliveryExclusion(recipient)
  const expired = chosen && retryExpired(chosen, now)
  const pause =
    chosen && !pastDue && !expired && !chosen.retryBlocked && providerPause(chosen, now)
  const waiting = chosen?.status === 'waiting'
  const currentRisk = chosen && risks.find((r) => keyFor(r) === keyFor(chosen))
  const allowed = data.mailCourses
  const outside = chosenTask && allowed && !allowed.includes(chosenTask.courseId)
  const canSubmit =
    chosen &&
    chosen.status === 'failed' &&
    enabled &&
    !deliveryBlock({ m: chosen, task: chosenTask, who: recipient }, allowed, now) &&
    !data.grades.some((g) => keyFor(g) === keyFor(chosen)) &&
    !data.completed[chosen.studentId]?.includes(chosen.taskId) &&
    currentRisk?.level === 'High'
  const shown = filtered.slice(0, visible)
  const selectable = shown.filter(
    (row) =>
      (row.m.status === 'preview' || row.m.status === 'waiting') &&
      !providerPause(row.m, now) &&
      (!enabled || !deliveryBlock(row, allowed, now)),
  )
  const choices = new Set(selectable.map((row) => row.m.id))
  const batch = selectable.filter((row) => checked.includes(row.m.id)).map((row) => row.m)
  const picked = batch.map((m) => m.id)
  const countAllowed = data.courses.filter((c) => !allowed || allowed.includes(c.id)).length
  return (
    <div className="sgPage">
      <div className="pageHead">
        <div>
          <h1>Emails</h1>
          <p>
            {inboxOpen
              ? 'Read incoming messages and reply from your Achieva address.'
              : 'Review study reminders for open tasks with a high risk estimate.'}
          </p>
        </div>
        {!inboxOpen && (
          <div className="headActions mailActions">
            <button className="btn" onClick={() => setEditingTemplate(true)}>
              <FileText size={17} />
              Email template
            </button>
            <button className="btn" onClick={() => setConfig(true)}>
              <Settings2 size={17} /> Delivery settings
            </button>
          </div>
        )}
      </div>
      <div role="group" aria-label="Email views" className="mailViews">
        <button aria-pressed={!inboxOpen} onClick={() => showInbox(false)}>
          <MailIcon size={17} aria-hidden />
          Risk reminders
        </button>
        <button aria-pressed={inboxOpen} onClick={() => showInbox(true)}>
          <Inbox size={17} aria-hidden />
          Inbox
        </button>
      </div>
      {visited && view === 'instructor' && (
        <div hidden={!inboxOpen}>
          <PrivateInbox />
        </div>
      )}
      <div hidden={inboxOpen}>
        {editingTemplate && (
          <MailTemplateEditor
            exampleId={filtered.find((row) => row.task)?.task?.id}
            close={() => setEditingTemplate(false)}
          />
        )}
        <section className="panel sgBanner">
          <div className="sgMailIcon">
            {enabled ? <MailCheck size={23} /> : <MailIcon size={23} />}
          </div>
          <div>
            <h2>
              {enabled
                ? data.mailManual
                  ? 'Manual delivery enabled'
                  : 'Automatic email enabled'
                : 'Preview mode'}
            </h2>
            <p>
              {enabled
                ? data.mailManual
                  ? 'Review and confirm each submission.'
                  : 'Instructor saves can send eligible reminders automatically.'
                : 'Student reminders stay in this workspace. No student email is sent.'}{' '}
              {enabled &&
                'Delivery covers ' +
                  countAllowed +
                  ' active ' +
                  (countAllowed === 1 ? 'course.' : 'courses.')}
            </p>
            <p>
              {eligible} {eligible === 1 ? 'eligible recipient' : 'eligible recipients'} across
              active courses.
            </p>
          </div>
          <button className="btn" onClick={() => navigate('/students', 'opt-in-roster')}>
            <Users size={16} />
            {optedIn} opted in overall
          </button>
        </section>
        <section className="panel sgPanel">
          <div className="sgFilters sgRiskFilters mailFilters">
            <SearchBox
              label="Search recipients or tasks"
              value={filters.query}
              change={(query) => update({ query })}
            />
            <MailPickers rows={scoped} filters={filters} update={update} />
          </div>
          <div className="sgLine mailSummary">
            <span role="status">
              {filtered.length} {filtered.length === 1 ? 'reminder' : 'reminders'}
              {restricted ? ' of ' + mail.length : ''}
            </span>
            {restricted && filtered.length > 0 && (
              <button className="textLink" onClick={clear}>
                Clear filters
              </button>
            )}
            {!!selectable.length && (
              <div className="mailBatch">
                {batch.length > 0 ? (
                  <button className="textLink" onClick={() => setChecked([])}>
                    Clear selection
                  </button>
                ) : (
                  <button
                    className="textLink"
                    onClick={() => setChecked(selectable.slice(0, 8).map((r) => r.m.id))}
                  >
                    {selectable.length > 8
                      ? 'Select first 8'
                      : 'Select all shown (' + selectable.length + ')'}
                  </button>
                )}
                <button
                  className={batch.length ? 'btn primary' : 'btn'}
                  disabled={!batch.length}
                  onClick={() => setReview(batch)}
                >
                  Review selected{batch.length ? ' (' + batch.length + '/8)' : ''}
                </button>
              </div>
            )}
            <MailSort value={order} change={setOrder} />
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
                <tbody ref={body}>
                  {shown.map(({ m, who, task, course, dueLabel, historicalDetail }) => (
                    <tr key={m.id} onClick={() => setSelected(m.id)}>
                      <td className="sgStudent">
                        <div className="mailSelect">
                          <input
                            type="checkbox"
                            className="mailTick"
                            aria-label={
                              'Select ' +
                              m.to +
                              ' · ' +
                              (course?.code ?? '') +
                              ' · ' +
                              (task?.title ?? 'Archived task') +
                              (historicalDetail ?? currentDetail(task))
                            }
                            checked={picked.includes(m.id)}
                            disabled={
                              !choices.has(m.id) || (!picked.includes(m.id) && picked.length >= 8)
                            }
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setChecked(
                                e.target.checked
                                  ? [...picked, m.id]
                                  : picked.filter((id) => id !== m.id),
                              )
                            }
                          />
                          <span>
                            <strong>{who?.name || 'Former student'}</strong>
                            <small>{m.to}</small>
                          </span>
                        </div>
                      </td>
                      <td className="sgTask">
                        {task?.title || 'Archived task'}
                        {course && (
                          <small>
                            {historicalDetail !== undefined ? receiptCourse(course) : course.code}
                            {m.status === 'failed' && ' · ' + course.name} · {task?.kind}
                            {dueLabel && ' · ' + dueLabel}
                          </small>
                        )}
                      </td>
                      <td className="sgDue">{dateLabel(m.createdAt)}</td>
                      <td className="sgBadge">
                        <EmailStatus mail={m} task={tasks.get(m.taskId)} now={now} />
                      </td>
                      <td className="sgOpen">
                        <button
                          className="sgLink"
                          aria-label={
                            'View message for ' +
                            m.to +
                            ', ' +
                            (task?.title || 'Archived task') +
                            (historicalDetail ?? currentDetail(task))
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
              reset={restricted ? clear : undefined}
            />
          )}
          <Summary total={filtered.length} shown={visible} show={showMore} />
          <aside className="sgNote">
            <Info size={17} />
            <details className="mailReview">
              <summary>How reminders work</summary>
              <p>
                Achieva creates a preview when the estimated chance of scoring below 70% reaches 60%
                for an assigned, ungraded and incomplete task. The calculation uses full precision
                and a model fitted to synthetic examples.
              </p>
              <p>
                Only opted-in students with valid addresses in allowed courses can receive
                reminders. One accepted reminder per student and task is allowed before the
                deadline. Past-due previews are for review only.
              </p>
              <p>
                Manual delivery requires confirmation. Automatic delivery checks instructor saves,
                up to eight messages at a time. Additional reminders wait for review. Viewing a page
                or saving a template never sends email.
              </p>
              <p>
                Accepted means the provider accepted the message for delivery. Inbox placement and
                reading are unconfirmed.
              </p>
            </details>
          </aside>
        </section>
        {config && <MailSettings close={() => setConfig(false)} />}
        {review && (
          <MailReview
            batch={review}
            close={() => setReview(null)}
            done={() => {
              setReview(null)
              setSelected('')
              setChecked([])
            }}
          />
        )}
        {chosen && !confirm && !review && (
          <Modal title="Message details" onClose={() => setSelected('')}>
            <div className="sgDetail">
              <EmailStatus mail={chosen} task={chosenTask} now={now} />
              <p>
                To {chosen.to} · Created {dateLabel(chosen.createdAt)}
                {chosen.firstAttemptAt && ' · First attempt ' + dateLabel(chosen.firstAttemptAt)}
              </p>
              {currentRisk && chosen.status !== 'sent' && chosen.status !== 'queued' && (
                <div className="mailWhy">
                  <strong>
                    {chosen.status === 'failed' ? 'Current risk estimate' : 'Why this reminder?'}
                  </strong>
                  <p>
                    Achieva currently estimates a {percent(currentRisk)} chance of scoring below 70%
                    on {chosenTask?.title}
                    {currentDetail(chosenTask)}. The reminder threshold is 60%.
                  </p>
                  <p className="sgFine">
                    {currentRisk.priorCount < 3 ? 'Limited grade history. ' : ''}This estimate uses
                    synthetic training data. Only instructors see this explanation here.
                  </p>
                </div>
              )}
              <article className="sgMessage">
                <strong>{chosen.subject}</strong>
                <p>{chosen.body}</p>
              </article>
              {chosen.status === 'preview' && <p className="sgFine">No email has been sent.</p>}
              {pause && <p role="status">{pauseAdvice(pause)}</p>}
              {waiting && !pastDue && !chosen.retryBlocked && !pause && (
                <p role="status">
                  Review the recipient and task before sending. A changed address or the
                  eight-message limit can put a reminder on hold.
                  {!enabled && !exclusion && ' Enable email in Delivery settings to send it.'}
                </p>
              )}
              {exclusion && chosen.status !== 'sent' && chosen.status !== 'queued' && (
                <p className="sgFine">{exclusion}</p>
              )}
              {outside && chosen.status !== 'sent' && (
                <p>This course is outside the delivery settings.</p>
              )}
              {chosen.retryBlocked && chosen.failureReason && <p>{chosen.failureReason}</p>}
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
                {(chosen.status === 'preview' || waiting) && (
                  <button
                    className="btn primary"
                    disabled={!!pause}
                    onClick={() => setReview([chosen])}
                  >
                    <MailIcon size={16} />{' '}
                    {enabled &&
                    !deliveryBlock(
                      { m: chosen, who: recipient, task: chosenTask },
                      allowed,
                      now,
                    )
                      ? 'Review and send'
                      : 'Review reminder'}
                  </button>
                )}
                {canSubmit && (
                  <button className="btn primary" disabled={busy} onClick={() => setConfirm(true)}>
                    <RotateCw size={16} /> Retry
                  </button>
                )}
              </div>
            </div>
          </Modal>
        )}
        {confirm && (
          <Modal title="Retry this message?" onClose={() => setConfirm(false)}>
            <div className="sgDetail">
              <p>
                {canSubmit && chosen
                  ? 'Send the same message to ' +
                    chosen.to +
                    ' again? Check the provider log first if the earlier delivery was uncertain.'
                  : pause
                    ? pauseAdvice(pause)
                    : 'This reminder is no longer eligible for delivery.'}
              </p>
              <div className="actions">
                <button className="btn" onClick={() => setConfirm(false)}>
                  Cancel
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !canSubmit}
                  onClick={async () => {
                    if (canSubmit && chosen && (await retryMail(chosen.id))) setConfirm(false)
                  }}
                >
                  Send again
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </div>
  )
}
