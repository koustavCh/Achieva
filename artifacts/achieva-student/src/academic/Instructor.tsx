import { unlinkDeletedTask } from './plan-actions'
import { repeatedTimes, sessionWhen } from './planner-time'
import { riskPercent } from './risk'
import { bulkSelection, selectedIds, toggleSelection } from './bulk-selection'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  GraduationCap,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { useWorkspace, Modal } from './workspace'
import {
  averageGrade,
  dateLabel,
  id,
  isAssigned,
  kinds,
  localInput,
  rawScore,
  gradePercent,
  type Data,
  type Grade,
  type Kind,
  type Student,
  type Task,
} from './types'
import { matchesStudent, includesCourse } from './course-scope'
import { abbreviatedName, initial, studentLabel } from './student-identity'
import { normalizedEmail, validEmail, hasEmailConsent } from './student-email'
import { hiddenByFilters, rosterRows, studentGradeScope } from './roster'
import { readSort, StudentSort } from './StudentSort'
import { CourseFilter } from './CourseFilter'
import { clearTaskReads, dropEnrollment, resetEnrollment } from './enrollment'
import {
  readGradeLink,
  readStudentLink,
  writeGradeLink,
  gradeChoice,
  gradeIds,
} from './gradebook-link'
import { GradePicker } from './GradePicker'
import { GradeStatusFilter } from './GradeStatusFilter'
import {
  deviceZone,
  taskDescription,
  taskQualifier,
  taskMatches,
  localDeadline,
  taskScopeSummary,
} from './task-details'
import {
  awaitingGrade,
  eligibleGradeChoices,
  gradeTaskLabels,
  gradeScope,
  gradeRows,
  gradeKey as keyOf,
  readStatuses,
  deadlines,
} from './grade-filters'
import { sortGrades, parseGradeOrder } from './grade-sort'
import { termLabel } from './course-identity'
import { GradeSort } from './GradeSort'
import './instructor.css'

const query = () => new URLSearchParams(window.location.search)
const labelCount = (count: number, thing: string) => count + ' ' + thing + (count === 1 ? '' : 's')
const nameParts = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map(initial)
    .slice(0, 2)
    .join('')
    .toUpperCase()
const progress = (total: number, recorded: number) =>
  total ? Math.round((recorded / total) * 100) : 0

function useDeepLink(blocked: boolean, activate: (params: URLSearchParams) => void) {
  const search = window.location.search
  useEffect(() => {
    if (blocked || !search || window.location.search !== search) return
    const params = query()
    activate(params)
    for (const key of ['new', 'student', 'grade', 'task', 'tasks', 'focusCourse'])
      params.delete(key)
    const rest = params.toString()
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + (rest ? '?' + rest : '') + window.location.hash,
    )
  }, [search, blocked])
}

function Finder({
  value,
  change,
  label,
}: {
  value: string
  change: (q: string) => void
  label: string
}) {
  return (
    <div className="insFind">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  )
}
function Identity({ student, onClick }: { student: Student; onClick?: () => void }) {
  const name = (
    <>
      <span className={'insAvatar hue' + (student.name.charCodeAt(0) % 5)} aria-hidden="true">
        {nameParts(student.name)}
      </span>
      <span className="insIdentityText">
        <strong>{student.name}</strong>
        <small>{student.email}</small>
      </span>
    </>
  )
  return onClick ? (
    <button type="button" className="insIdentity" onClick={onClick} title={'View ' + student.name}>
      {name}
    </button>
  ) : (
    <div className="insIdentity">{name}</div>
  )
}
function IconAction({
  label,
  action,
  danger,
  children,
}: {
  label: string
  action: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={'insTool' + (danger ? ' insRed' : '')}
      onClick={action}
    >
      {children}
    </button>
  )
}
function NoRows({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return (
    <div className="insEmpty">
      <ClipboardList size={28} />
      <h3>{title}</h3>
      <p>{note}</p>
      {children}
    </div>
  )
}
function usePage<T>(array: T[], key: string, name: 'students' | 'grades' | 'tasks', active = true) {
  const size = 12
  const [position, setPosition] = useState(() => {
    const stored = history.state?.pages?.[name]
    return {
      key,
      page:
        stored?.key === key && Number.isSafeInteger(stored.page) && stored.page >= 0
          ? Number(stored.page)
          : 0,
    }
  })
  const setPage = (page: number) => setPosition({ key, page })
  const page = position.key === key ? position.page : 0
  const current = Math.min(page, Math.max(0, Math.ceil(array.length / size) - 1))
  // Inactive subtabs can have no rows while their data is being filtered.
  // Preserve their position until they are displayed and can be clamped.
  useEffect(() => {
    if (!active) return
    const next = { key, page: current }
    if (position.key !== key || position.page !== current) setPosition(next)
    history.replaceState({ ...history.state, pages: { ...history.state?.pages, [name]: next } }, '')
  }, [active, name, key, current, position])
  const first = current * size
  const rows = array.slice(first, first + size)
  const nav =
    array.length > size ? (
      <div className="insPager">
        <span>
          {first + 1}–{first + rows.length} of {array.length}
        </span>
        <button
          className="insTool"
          disabled={!current}
          aria-label="Previous page"
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <button
          className="insTool"
          disabled={first + size >= array.length}
          aria-label="Next page"
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={17} />
        </button>
      </div>
    ) : null
  return { rows, nav }
}
function useSelection(keys: string[]) {
  const { version } = useWorkspace()
  const [snapshot, set] = useState(() => bulkSelection(version))
  const selected = selectedIds(snapshot, version)
  const filtered = keys.filter((key) => selected.has(key))
  const toggle = (key: string) => set((prev) => toggleSelection(prev, version, key))
  const clear = () => set(bulkSelection(version))
  const all = keys.length > 0 && filtered.length === keys.length
  return {
    selected: filtered,
    clear,
    all,
    master: (noun: string) => (
      <input
        type="checkbox"
        aria-label={'Select all ' + keys.length + ' matching ' + noun}
        title={'Select all ' + keys.length + ' matching ' + noun}
        ref={(el) => {
          if (el) el.indeterminate = filtered.length > 0 && !all
        }}
        checked={all}
        disabled={!keys.length}
        onChange={() => set(bulkSelection(version, all ? [] : keys))}
      />
    ),
    box: (key: string, label: string) => (
      <input
        type="checkbox"
        aria-label={'Select ' + label}
        checked={selected.has(key)}
        onChange={() => toggle(key)}
      />
    ),
  }
}
function SelectionBar({
  count,
  noun,
  remove,
  clear,
}: {
  count: number
  noun: string
  remove: () => void
  clear: () => void
}) {
  if (!count) return null
  return (
    <div className="insSelection">
      <span>{labelCount(count, noun)} selected across all pages</span>
      <div className="insRow">
        <button type="button" className="btn" onClick={clear}>
          Clear selection
        </button>
        <button type="button" className="btn danger" onClick={remove}>
          <Trash2 size={16} />
          Delete selected
        </button>
      </div>
    </div>
  )
}
type Confirmation = {
  title: string
  label: string
  detail: ReactNode
  action: () => Promise<boolean>
  bulk?: boolean
}
function Confirm({ info, close }: { info: Confirmation; close: () => void }) {
  const { busy } = useWorkspace()
  const [ack, setAck] = useState(false)
  return (
    <Modal title={info.title} onClose={close}>
      <div className="insForm">
        <div className="insWarning">{info.detail}</div>
        {info.bulk && (
          <label className="insCheck">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
            understand this permanently deletes the selected records.
          </label>
        )}
        <div className="actions">
          <button className="btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button
            className="btn danger"
            disabled={busy || (!!info.bulk && !ack)}
            onClick={async () => {
              if (await info.action()) close()
            }}
          >
            {info.label}
          </button>
        </div>
      </div>
    </Modal>
  )
}
function StudentEditor({
  original,
  close,
  search,
  onSaved,
}: {
  original?: Student
  close: () => void
  search: string
  onSaved: (student: Student) => void
}) {
  const { data, catalog, courseId, scope, save, busy, emailConfigured, teamRecipient } = useWorkspace()
  const [record, setRecord] = useState<Student>(
    () =>
      original ?? {
        id: id(),
        name: '',
        email: '',
        year: 'Year 1',
        courseIds: courseId === 'all' ? [] : [courseId],
        emailOptIn: false,
      },
  )
  const [error, setError] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [includePast, setIncludePast] = useState(false)
  const hidden = hiddenByFilters(record, scope, search)
  const added = record.courseIds.filter((c) => !original?.courseIds.includes(c))
  const now = Date.now()
  const past = data.tasks.filter(
    (t) => added.includes(t.courseId) && Date.parse(t.due) < now,
  ).length
  const removed = original?.courseIds.filter((c) => !record.courseIds.includes(c)) ?? []
  const isSample = original?.demo
  const [agreedAddress, setAgreedAddress] = useState(original?.emailOptIn ? original.email : '')
  const email = normalizedEmail(record.email)
  const changedAddress = original && normalizedEmail(original.email) !== email
  const optedIn = !isSample && !changedAddress && hasEmailConsent(agreedAddress, email)
  function update(change: Partial<Student>) {
    setError('')
    setRecord({ ...record, ...change })
  }
  async function submit() {
    const enrolledAt = { ...original?.enrolledAt }
    for (const cid of removed) delete enrolledAt[cid]
    const start = new Date().toISOString()
    if (!includePast) for (const cid of added) enrolledAt[cid] = start
    const student = {
      ...record,
      // Toggling a checkbox off and back on must not turn a review into a send.
      courseIds: original && !added.length && !removed.length ? original.courseIds : record.courseIds,
      enrolledAt: Object.keys(enrolledAt).length ? enrolledAt : undefined,
      name: record.name.trim(),
      email,
      emailOptIn: optedIn,
    }
    if (!student.name || !student.courseIds.length)
      return setError('Enter a name and select at least one course.')
    if (!validEmail(student.email)) return setError('Enter a valid email address.')
    if (data.students.some((s) => s.id !== student.id && s.email.toLowerCase() === student.email))
      return setError('This email is already in the roster.')
    if (removed.length && !confirmed) return setError('Confirm the change to course enrollment.')
    const ok = await save(
      (d) => {
        if (original) {
          if (removed.length) dropEnrollment(d, student.id, removed)
          resetEnrollment(d, student.id, added)
          d.students = d.students.map((s) => (s.id === student.id ? student : s))
        } else d.students.push(student)
      },
      original ? 'Student updated' : 'Student added',
      removed.length ? undefined : { kind: 'record' },
    )
    if (ok) {
      onSaved(student)
      close()
    }
  }
  return (
    <Modal title={original ? 'Edit student' : 'Add student'} onClose={close}>
      <form
        className="insForm"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="field">
          Full name
          <input
            required
            maxLength={100}
            placeholder="Student name"
            aria-describedby={isSample ? 'sampleNameVisibility' : undefined}
            autoComplete="off"
            value={record.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        {isSample && (
          <p id="sampleNameVisibility" className="insHelp">
            This is a sample record. Classmates in shared courses can see{' '}
            <strong>{abbreviatedName(record.name) || 'the abbreviated name'}</strong> in Cohorts.
            Use a fictional name.
          </p>
        )}
        {record.id === 'team-student' && (
          <p className="insHelp">Linked to your Student login. Use your verified Rutgers email to test reminders.</p>
        )}
        <label className="field">
          Email address
          <input
            type="email"
            required
            maxLength={254}
            placeholder="student@example.edu"
            autoComplete="off"
            value={record.email}
            onChange={(e) => update({ email: e.target.value })}
          />
        </label>
        <label className="field">
          Year
          <select value={record.year} onChange={(e) => update({ year: e.target.value })}>
            {[
              ...new Set([
                'Year 1',
                'Year 2',
                'Year 3',
                'Year 4',
                'Year 5',
                'Graduate',
                record.year,
              ]),
            ].map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        {record.courseIds.some((id) => catalog.courses.find((c) => c.id === id)?.archived) && (
          <p className="insHelp">
            Archived enrollments are preserved. Restore the section in Courses to edit them.
          </p>
        )}
        <fieldset className="insCourses">
          <legend>Enrolled courses</legend>
          {data.courses.map((c) => (
            <label key={c.id} className="insCheck">
              <input
                type="checkbox"
                checked={record.courseIds.includes(c.id)}
                onChange={(e) => {
                  setConfirmed(false)
                  if (!e.target.checked && added.length === 1 && added.includes(c.id))
                    setIncludePast(false)
                  update({
                    courseIds: e.target.checked
                      ? [...record.courseIds, c.id]
                      : record.courseIds.filter((i) => i !== c.id),
                  })
                }}
              />
              <span>
                <b>{c.code}</b> · {c.name}
              </span>
            </label>
          ))}
        </fieldset>
        {hidden && record.courseIds.length > 0 && (
          <p className="insHelp insEnrollment" role="status">
            This student will be saved but hidden by {hidden}. You can clear filters after saving.
          </p>
        )}
        {added.length > 0 && (
          <div className="insEnrollment">
            <label className="insCheck">
              <input
                type="checkbox"
                checked={includePast}
                onChange={(e) => setIncludePast(e.target.checked)}
                aria-describedby="insEnrollmentDetails"
              />
              Include past tasks
            </label>
            <p className="insHelp" id="insEnrollmentDetails" aria-live="polite">
              {labelCount(past, 'task')} due before enrollment will be{' '}
              {includePast ? 'included' : 'skipped'}.
              {original && ' This choice applies only to newly added courses.'}
            </p>
          </div>
        )}
        {removed.length > 0 && (
          <label className="insWarning insCheck">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Remove enrollment in{' '}
            {data.courses
              .filter((c) => removed.includes(c.id))
              .map((c) => c.code)
              .join(', ')}{' '}
            and delete grades, task progress, study plans and course alerts for those courses. The
            student also leaves their study circles and loses those course favorites. Reminders
            linked to those courses, tasks or plans are removed. Personal reminders without a course are kept.
          </label>
        )}
        {isSample ? (
          <p className="insHelp">Sample student. Email delivery is disabled for this record.</p>
        ) : teamRecipient && email !== teamRecipient ? (
          <p className="insHelp">
            Only your verified Rutgers address can receive email. Other addresses stay in preview.
            {original?.emailOptIn && ' Saving this change will turn off consent.'}
          </p>
        ) : changedAddress ? (
          <p className="insHelp">
            Changing the address turns off risk email. Save the new address first, then request
            fresh consent.
          </p>
        ) : (
          <div>
            <label className="insCheck">
              <input
                type="checkbox"
                disabled={!validEmail(email)}
                checked={optedIn}
                onChange={(e) => setAgreedAddress(e.target.checked ? email : '')}
              />
              The student agreed to receive risk alerts at this address.
            </label>
            <p className="insHelp">
              {!validEmail(email)
                ? 'Enter a valid address before recording consent.'
                : emailConfigured && data.emailEnabled
                  ? 'Only open high-risk tasks with future deadlines can trigger email.'
                  : 'Delivery also requires a configured and enabled email service.'}
            </p>
          </div>
        )}
        {error && (
          <div className="insError" role="alert">
            {error}
          </div>
        )}
        <div className="actions">
          <button className="btn" type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={busy}>
            {original ? 'Save changes' : 'Add student'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
function StudentSummary({
  student: s,
  close,
  edit,
  gradebook,
}: {
  student: Student
  close: () => void
  edit: () => void
  gradebook: () => void
}) {
  const { data, risks, switchView, catalog, scope } = useWorkspace()
  const { courses, selected, total, count } = studentGradeScope(data, s, scope)
  return (
    <Modal title="Student overview" onClose={close}>
      <div className="insForm">
        <Identity student={s} />
        <p className="insHelp">
          {s.year} ·{' '}
          {labelCount(courses.length, 'active course')}{' '}
          · Risk email{' '}
          {!validEmail(s.email)
            ? 'off · Correct the email address'
            : s.emailOptIn && !s.demo
              ? 'opted in'
              : 'off'}
        </p>
        <div>
          {courses.map((c) => {
            const tasks = data.tasks.filter((t) => t.courseId === c.id && isAssigned(s, t))
            const scores = data.grades
              .filter((g) => g.studentId === s.id && tasks.some((t) => t.id === g.taskId))
              .map((g) =>
                rawScore(
                  g,
                  tasks.find((t) => t.id === g.taskId)!,
                ),
              )
            const high = risks.filter(
              (r) =>
                r.studentId === s.id &&
                r.level === 'High' &&
                tasks.some((t) => t.id === r.taskId) &&
                !data.grades.some((g) => g.studentId === s.id && g.taskId === r.taskId) &&
                !data.completed[s.id]?.includes(r.taskId),
            )
            return (
              <div className="insBreakdown" key={c.id}>
                <div>
                  <strong>
                    {c.code} · {c.name}
                  </strong>
                  <small>
                    {scores.length} of {tasks.length} graded
                    {high.length ? ' · ' + high.length + ' open high-risk' : ''}
                  </small>
                  {s.enrolledAt?.[c.id] && (
                    <small>Tasks due from {dateLabel(s.enrolledAt[c.id])}</small>
                  )}
                </div>
                <b>{averageGrade(scores)}</b>
              </div>
            )
          })}
        </div>
        {catalog.courses.some((c) => c.archived && s.courseIds.includes(c.id)) && (
          <p className="insHelp">
            Archived enrollments are available under Courses → Archived courses.
          </p>
        )}
        {scope.ids.length > 0 && (
          <p className="insHelp insEnrollment">
            This overview includes all active courses ({labelCount(total, 'grade')}).{' '}
            <strong>View grades</strong> keeps your course filter and opens {labelCount(count, 'grade')}
            {' '}for {selected.map((c) => c.code).join(', ')}.
          </p>
        )}
        <div className="insRow">
          <button className="btn" onClick={edit}>
            <Pencil size={15} />
            Edit student
          </button>
          <button
            className="btn"
            onClick={() => {
              close()
              switchView('student', s.id)
            }}
          >
            Preview student view
          </button>
          <button className="btn primary" onClick={gradebook}>
            <BookOpen size={15} />
            View grades
          </button>
        </div>
      </div>
    </Modal>
  )
}
function gradeInfo(data: Data) {
  const taskMap = new Map(data.tasks.map((t) => [t.id, t]))
  const grades = new Map(data.grades.map((g) => [keyOf(g), g]))
  return { taskMap, grades }
}

export function Students() {
  const { data, catalog, scope, risks, save, navigate, view, setCourseId } = useWorkspace()
  const canEdit = view === 'instructor'
  const [search, setSearch] = useState<string>(() =>
    typeof history.state?.studentSearch === 'string' ? history.state.studentSearch : '',
  )
  useEffect(() => {
    history.replaceState({ ...history.state, studentSearch: search }, '')
  }, [search])
  const [sort, setSort] = useState(readSort)
  const [edit, setEdit] = useState<Student | 'new'>()
  const [summary, setSummary] = useState<Student>()
  const [savedId, setSavedId] = useState('')
  const saved = savedId && data.students.find((s) => s.id === savedId)
  const hidden = saved && hiddenByFilters(saved, scope, search)
  const [confirm, setConfirm] = useState<Confirmation>()
  const linked = readStudentLink(query(), data.students)
  const blocked = linked === null || (!!linked && !matchesStudent(scope, linked))
  useDeepLink(blocked, (params) => {
    if (params.has('new') && canEdit && data.courses.length) setEdit('new')
    else if (linked) setSummary(linked)
  })
  const selectedCourses = data.courses.filter((c) => scope.ids.includes(c.id))
  const compare = selectedCourses.length > 1
  const filterKey = JSON.stringify([search, scope])
  const visible = useMemo(
    () => rosterRows(data, risks, scope, search, sort.levels),
    [data, risks, scope, search, sort],
  )
  const { rows, nav } = usePage(visible, JSON.stringify([filterKey, sort]), 'students')
  const selection = useSelection(visible.map((v) => v.s.id))
  useEffect(() => {
    selection.clear()
    setSavedId('')
  }, [filterKey])
  const labels = new Map(rows.map(({ s }) => [s.id, studentLabel(s, data.students)]))
  const showRisk = sort.levels.some((l) => l.field === 'risk')
  const showUngraded = sort.levels.some((l) => l.field === 'ungraded')
  const resetFilters = () => {
    setSearch('')
    setCourseId('all')
  }
  function remove(ids: string[]) {
    const selectedIds = new Set(ids)
    const targets = data.students.filter((s) => selectedIds.has(s.id))
    const n = catalog.grades.filter((g) => selectedIds.has(g.studentId)).length
    setConfirm({
      title: ids.length === 1 ? 'Delete student?' : 'Delete selected students?',
      label: 'Delete ' + (ids.length === 1 ? 'student' : labelCount(ids.length, 'student')),
      bulk: ids.length > 1,
      detail: (
        <>
          {targets.some((s) => s.id === 'team-student' || (s.id === 'st-01' && s.demo)) && (
            <p className="insWarning">
              This includes the learner linked to the Student login. Deleting that record disables
              the login until the testing records are reset.
            </p>
          )}
          <ul className="insDeleteList" aria-label="Students to remove">
            {targets.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong> · {s.email}
              </li>
            ))}
          </ul>
          <p>
            This removes the selected students from the entire roster, including active and archived
            course enrollments, {labelCount(n, 'grade')}, study plans and alerts. This also
            permanently deletes their risk reminder email history and delivery receipts. Inbox
            messages and replies are kept. This cannot be undone.
          </p>
        </>
      ),
      action: async () => {
        const ok = await save(
          (d) => {
            for (const s of targets) dropEnrollment(d, s.id, s.courseIds, true)
            d.students = d.students.filter((s) => !selectedIds.has(s.id))
          },
          'Removed ' + labelCount(ids.length, 'student'),
        )
        if (ok) selection.clear()
        return ok
      },
    })
  }
  const gradesFor = (s: Student) => navigate('/gradebook?student=' + encodeURIComponent(s.id))
  if (blocked)
    return (
      <div className="insPage">
        <div className="pageHead">
          <h1>Students</h1>
        </div>
        <section className="panel insPanel" role="alert">
          <NoRows
            title="Student unavailable"
            note={
              linked
                ? studentLabel(linked, data.students) + ' is outside the selected courses.'
                : 'This link is invalid, refers to multiple students or points to a removed student.'
            }
          >
            {linked && (
              <button className="btn primary" onClick={() => setCourseId('all')}>
                Clear course filters and open student
              </button>
            )}
            <button
              className={linked ? 'btn' : 'btn primary'}
              onClick={() => navigate('/students')}
            >
              View students
            </button>
          </NoRows>
        </section>
      </div>
    )
  return (
    <div className="insPage">
      <div className="pageHead">
        <div>
          <h1>Students</h1>
          <p>View enrollment and assessment results across your courses.</p>
        </div>
        {canEdit && (
          <button
            className="btn primary"
            disabled={!data.courses.length}
            onClick={() => setEdit('new')}
          >
            <UserPlus size={17} />
            Add student
          </button>
        )}
      </div>
      {!data.courses.length && (
        <p className="insWarning">
          Add or restore a course before creating new records.{' '}
          <button className="insLink" onClick={() => navigate('/courses')}>
            Open Courses
          </button>
        </p>
      )}
      <section className="panel insPanel">
        <div className="insBar insRosterBar">
          <Finder label="Search name or email" value={search} change={setSearch} />
          <CourseFilter />
          <StudentSort choice={sort} onChange={setSort} />
        </div>
        <div className="insMeta">
          <span aria-live="polite">
            {labelCount(visible.length, 'student')} ·{' '}
            {compare
              ? (scope.match === 'all' ? 'Enrolled in all' : 'Enrolled in any') +
                ' of ' +
                selectedCourses.map((c) => c.code).join(', ')
              : selectedCourses[0]?.name || 'All courses'}
          </span>
          {(!!search || !!scope.ids.length) && (
            <button className="insLink" onClick={resetFilters}>
              Clear filters
            </button>
          )}
        </div>
        {saved && hidden && (
          <p role="status" className="insSavedNotice">
            <strong>{studentLabel(saved, data.students)}</strong> was saved but is hidden by {hidden}.
            {' '}Use Clear filters to show this student.
          </p>
        )}
        {canEdit && (
          <SelectionBar
            count={selection.selected.length}
            noun="student"
            clear={selection.clear}
            remove={() => remove(selection.selected)}
          />
        )}
        {rows.length ? (
          <div className="tableWrap">
            <table className={'insTable insRosterRows' + (compare ? ' insCompare' : '')}>
              <thead>
                <tr>
                  {canEdit && <th className="insTick">{selection.master('students')}</th>}
                  <th>Student</th>
                  <th>Year</th>
                  <th>Enrolled in</th>
                  {compare &&
                    selectedCourses.map((c) => (
                      <th key={c.id} className="insCourseScore" title={c.name}>
                        {c.code}
                      </th>
                    ))}
                  <th title="Mean of recorded task percentages" className="insAverage">
                    {compare ? 'Combined average' : 'Average'}
                  </th>
                  {showRisk && (
                    <th className="insExtra" title="Highest risk probability among open tasks">
                      Open risk
                    </th>
                  )}
                  {showUngraded && <th className="insExtra">Ungraded</th>}
                  <th>Grades</th>
                  {canEdit && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ s, values, byCourse, risk, ungraded }) => (
                  <tr key={s.id}>
                    {canEdit && (
                      <td className="insTick">{selection.box(s.id, labels.get(s.id)!)}</td>
                    )}
                    <td>
                      <Identity student={s} onClick={canEdit ? () => setSummary(s) : undefined} />
                    </td>
                    <td>{s.year}</td>
                    <td>
                      <div className="insTags">
                        {s.courseIds.map((cid) => {
                          const active = data.courses.find((c) => c.id === cid)
                          const stored = !active && catalog.courses.find((c) => c.id === cid)
                          return (
                            <span className="insTag" key={cid}>
                              {active?.code ??
                                (stored
                                  ? stored.code +
                                    ' · Section ' +
                                    stored.section +
                                    ' · ' +
                                    termLabel(stored) +
                                    ' (archived)'
                                  : 'Course unavailable')}
                            </span>
                          )
                        })}
                      </div>
                    </td>
                    {compare &&
                      selectedCourses.map((c) => {
                        const scores = byCourse.get(c.id)
                        return (
                          <td key={c.id} className="insCourseScore" data-title={c.code}>
                            {scores?.length ? (
                              <span title={labelCount(scores.length, 'recorded grade')}>
                                {averageGrade(scores)}
                              </span>
                            ) : (
                              <span className="insNoScore">
                                {scores ? 'No grades' : 'Not enrolled'}
                              </span>
                            )}
                          </td>
                        )
                      })}
                    <td
                      className="insAverage"
                      data-title={compare ? 'Combined average' : 'Average'}
                    >
                      <strong>{averageGrade(values)}</strong>
                    </td>
                    {showRisk && (
                      <td className="insExtra" data-title="Open risk">
                        {risk === null ? '—' : riskPercent(risk)}
                      </td>
                    )}
                    {showUngraded && (
                      <td className="insExtra" data-title="Ungraded">
                        {ungraded}
                      </td>
                    )}
                    <td className="insGrades">
                      {canEdit ? (
                        <button
                          className="insLink"
                          onClick={() => gradesFor(s)}
                          aria-label={'View grades for ' + labels.get(s.id)!}
                        >
                          {values.length} graded
                        </button>
                      ) : (
                        values.length
                      )}
                    </td>
                    {canEdit && (
                      <td>
                        <div className="insRow">
                          <IconAction label={'Edit ' + labels.get(s.id)!} action={() => setEdit(s)}>
                            <Pencil size={16} />
                          </IconAction>
                          <IconAction
                            danger
                            label={'Delete ' + labels.get(s.id)!}
                            action={() => remove([s.id])}
                          >
                            <Trash2 size={16} />
                          </IconAction>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <NoRows
            title="No students found"
            note={
              data.students.length
                ? 'Try a different name or course.'
                : 'Add your first student to begin recording grades.'
            }
          />
        )}
        {compare && visible.length > 0 && (
          <p className="insAverageNote">
            The combined average counts each recorded assessment equally. Ungraded work is excluded.
          </p>
        )}
        {nav}
      </section>
      {edit && canEdit && (
        <StudentEditor
          original={edit === 'new' ? undefined : edit}
          search={search}
          onSaved={(s) => setSavedId(s.id)}
          close={() => setEdit(undefined)}
        />
      )}
      {summary && canEdit && (
        <StudentSummary
          student={summary}
          close={() => setSummary(undefined)}
          edit={() => {
            setEdit(summary)
            setSummary(undefined)
          }}
          gradebook={() => {
            setSummary(undefined)
            gradesFor(summary)
          }}
        />
      )}
      {confirm && canEdit && <Confirm info={confirm} close={() => setConfirm(undefined)} />}
    </div>
  )
}

function TaskEditor({
  original,
  defaultCourse,
  students,
  close,
}: {
  original?: Task
  defaultCourse?: string
  students: Student[]
  close: (task?: Task) => void
}) {
  const { data, scope, save, busy } = useWorkspace()
  const courses = data.courses.filter((c) => includesCourse(scope, c.id))
  const [task, setTask] = useState<Task>(
    () =>
      original ?? {
        id: id(),
        courseId: courses.find((c) => c.id === defaultCourse)?.id ?? courses[0]?.id ?? '',
        title: '',
        kind: 'Assignment',
        due: '',
        maxPoints: 100,
      },
  )
  // The draft owns an instant. Only a deliberate edit may reinterpret the
  // local digits, even when the device changes time zone with this form open.
  const zone = deviceZone()
  const [time, setTime] = useState(() => {
    const input = original
      ? localInput(new Date(original.due))
      : localInput(new Date(Date.now() + 7 * 86400000)).slice(0, 10) + 'T23:59'
    const instant = original?.due ?? localDeadline(input)
    return { instant, input, prior: instant, zone }
  })
  const [max, setMax] = useState(String(task.maxPoints))
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const grades = data.grades.filter((g) => g.taskId === task.id)
  const minMax = Math.max(0.01, ...grades.map((g) => g.points))
  const revise = !!original && grades.length > 0 && original.maxPoints !== Number(max)
  const deadline = time.instant
  const due = deadline ? localInput(new Date(deadline)) : time.input
  const occurrences = deadline ? repeatedTimes(new Date(deadline)) : []
  const course = courses.find((c) => c.id === task.courseId)
  const impact =
    deadline && course
      ? taskScopeSummary(data.students, students, { ...task, due: deadline }, original)
      : null
  const invalidTime = due !== '' && !deadline
  function editTime(input: string, choice?: string) {
    // A clock change can happen between rendering the picker and typing.
    // Redisplay the preserved draft before accepting new local digits.
    if (zone !== deviceZone())
      return setError('Your time zone changed. Check the displayed deadline and edit it again.')
    const instant = localDeadline(input, original?.due, choice ?? time.prior ?? undefined)
    setTime({ instant, input, prior: instant ?? time.prior, zone })
    setError('')
  }
  const change = (part: Partial<Task>) => {
    setTask({ ...task, ...part })
    setError('')
  }
  async function submit() {
    const currentZone = deviceZone()
    if (deadline && deadline !== original?.due && currentZone !== time.zone) {
      setTime({ ...time, zone: currentZone })
      return setError(
        'Your time zone changed to ' + currentZone + '. Review the local deadline and save again.',
      )
    }
    if (
      !task.title.trim() ||
      !course ||
      !deadline ||
      !Number.isFinite(Number(max)) ||
      Number(max) < minMax ||
      Number(max) > 1000000
    )
      return setError('Enter a title, course, due date and valid point total.')
    if (revise && !confirmed) return setError('Confirm the change to existing grades.')
    const updated = {
      ...task,
      title: task.title.trim(),
      due: deadline,
      maxPoints: Number(max),
    }
    const excluded =
      original && updated.due !== original.due
        ? data.students.filter((s) => isAssigned(s, original) && !isAssigned(s, updated))
        : []
    if (excluded.length) {
      const linked = new Set(
        [...grades, ...data.plans, ...data.reminders]
          .filter((item) => item.taskId === task.id)
          .map((item) => item.studentId),
      )
      const affected = excluded.find(
        (s) => linked.has(s.id) || data.completed[s.id]?.includes(task.id),
      )
      if (affected)
        return setError(
          'This task has a grade, plan, alert or completion for ' +
            studentLabel(affected, data.students) +
            '. Choose a due date on or after their enrollment.',
        )
    }
    if (
      await save(
        (d) => {
          if (original) d.tasks = d.tasks.map((t) => (t.id === task.id ? updated : t))
          else d.tasks.push(updated)
          if (excluded.length) {
            clearTaskReads(
              d,
              excluded.map((s) => s.id),
              [task.id],
            )
          }
        },
        original ? 'Task updated' : 'Task added',
        revise || excluded.length ? undefined : { kind: 'record' },
      )
    )
      close(updated)
  }
  return (
    <Modal title={original ? 'Edit task' : 'Add task'} onClose={() => close()}>
      <form
        className="insForm"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {original && (
          <p className="insHelp">
            {course?.code} · {original.title} · {taskDescription(original, data.tasks)}
          </p>
        )}
        <label className="field">
          Task name
          <input
            value={task.title}
            maxLength={160}
            required
            placeholder="e.g. Final exam"
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        <label className="field">
          Course
          <select
            value={task.courseId}
            required
            disabled={!!original}
            onChange={(e) => change({ courseId: e.target.value })}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="formGrid">
          <label className="field">
            Task type
            <select value={task.kind} onChange={(e) => change({ kind: e.target.value as Kind })}>
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Maximum points
            <input
              type="number"
              step="any"
              min={minMax}
              max={1000000}
              required
              value={max}
              onChange={(e) => {
                setMax(e.target.value)
                setConfirmed(false)
                setError('')
              }}
            />
          </label>
        </div>
        <label className="field">
          Due date and time
          <input
            type="datetime-local"
            aria-invalid={invalidTime}
            aria-describedby="task-deadline-note"
            required
            min="1900-01-01T00:00"
            max="2200-12-31T23:59"
            value={due}
            onChange={(e) => editTime(e.target.value)}
          />
        </label>
        <p
          id="task-deadline-note"
          className={invalidTime ? 'insError' : 'insHelp'}
          role={invalidTime ? 'alert' : time.zone !== zone ? 'status' : undefined}
        >
          {invalidTime
            ? `That time does not exist in ${time.zone} because the clocks change. Choose a different time in ${zone}.`
            : time.zone !== zone
              ? `Your time zone changed to ${zone}. The deadline is shown in local time.`
              : `Times use ${zone}.`}
        </p>
        {deadline && occurrences.length > 0 && (
          <label className="field">
            This time occurs twice. Choose the deadline.
            <select
              value={new Date(deadline).toISOString()}
              onChange={(e) => editTime(due, e.target.value)}
            >
              {occurrences.map((at, index) => (
                <option key={+at} value={at.toISOString()}>
                  {index === 0 ? 'First' : 'Second'} · {sessionWhen(at.toISOString())}
                </option>
              ))}
            </select>
          </label>
        )}
        {course && impact && (
          <div
            className={impact.outside || impact.removed ? 'insWarning' : 'insEnrollment insHelp'}
            role="status"
          >
            <strong>Course-wide · {course.code}</strong>
            <div>
              This task applies to {labelCount(impact.total, 'student')} enrolled by the deadline
              {impact.outside > 0 && `, including ${impact.outside} outside the current selection`}.
              {impact.removed > 0 &&
                ` ${labelCount(impact.removed, 'student')} would lose access with this deadline.`}
            </div>
          </div>
        )}
        {revise && (
          <label className="insCheck insWarning">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Keep earned points and recalculate percentages for {labelCount(grades.length, 'grade')}.
            The maximum must be at least {minMax}.
          </label>
        )}
        {error && (
          <div role="alert" className="insError">
            {error}
          </div>
        )}
        <div className="actions">
          <button className="btn" type="button" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || invalidTime}>
            {original ? 'Save changes' : 'Add task'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type GradeTarget = { studentId: string; taskId: string; fixed?: boolean; lockStudent?: boolean }
function GradeEditor({
  initial,
  close,
  roster,
  tasks,
}: {
  initial: GradeTarget
  close: (grade?: Grade) => void
  roster: Student[]
  tasks: Task[]
}) {
  const { data, busy, save } = useWorkspace()
  const [studentId, setStudentId] = useState(initial.studentId)
  const [taskId, setTaskId] = useState(initial.taskId)
  const lookup = (s: string, t: string) =>
    data.grades.find((g) => g.studentId === s && g.taskId === t)
  const [drafts, setDrafts] = useState(() => new Map<string, string>())
  const [error, setError] = useState('')
  const current = lookup(studentId, taskId)
  const pairKey = keyOf({ studentId, taskId })
  const points = drafts.get(pairKey) ?? String(current?.points ?? '')
  const task = tasks.find((t) => t.id === taskId)
  const student = roster.find((s) => s.id === studentId)
  const assigned = tasks.filter((t) => !student || isAssigned(student, t))
  const courses = data.courses.filter((c) => assigned.some((t) => t.courseId === c.id))
  const students = roster.filter((s) => !task || isAssigned(s, task))
  const change = (s: string, t: string) => {
    setError('')
    setStudentId(s)
    setTaskId(t)
  }
  async function submit() {
    if (
      !task ||
      !student ||
      !isAssigned(student, task) ||
      !points.trim() ||
      !Number.isFinite(Number(points)) ||
      Number(points) < 0 ||
      Number(points) > task.maxPoints
    )
      return setError(
        'Choose a student and their task, then enter a score within the allowed range.',
      )
    const grade = { studentId, taskId, points: Number(points) }
    if (
      await save(
        (d) => {
          const index = d.grades.findIndex((g) => keyOf(g) === keyOf(grade))
          if (index < 0) d.grades.push(grade)
          else d.grades[index] = grade
        },
        current ? 'Grade updated' : 'Grade added',
        { kind: 'record' },
      )
    )
      close(grade)
  }
  return (
    <Modal title={current ? 'Edit grade' : 'Add grade'} onClose={() => close()}>
      <form
        className="insForm"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="field">
          Student
          <select
            disabled={initial.fixed || initial.lockStudent}
            value={studentId}
            required
            onChange={(e) => change(e.target.value, taskId)}
          >
            <option value="">Choose student</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.email}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Task
          <select
            disabled={initial.fixed || (!!initial.taskId && tasks.length === 1)}
            value={taskId}
            required
            onChange={(e) => change(studentId, e.target.value)}
          >
            <option value="">Choose task</option>
            {courses.map((c) => (
              <optgroup key={c.id} label={c.code + ' · ' + c.name}>
                {assigned
                  .filter((t) => t.courseId === c.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {c.code} · {t.title} · {taskDescription(t, data.tasks)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {student && !assigned.length && (
          <p className="insHelp">This student has no eligible tasks in the selected courses.</p>
        )}
        {task && !students.length && (
          <p className="insHelp">
            No students in this view were enrolled by the deadline. Choose another task.
          </p>
        )}
        {student && task && awaitingGrade(data, student.id, task.id, current) && (
          <p className="insHelp insEnrollment">Student marked complete. Awaiting your grade.</p>
        )}
        {current && (
          <div className="insHelp">
            Current grade: {current.points} / {task?.maxPoints}. Saving will replace this grade.
          </div>
        )}
        {!initial.fixed && (!student || !task) && (
          <p className="insHelp">
            Only eligible students and tasks in this selection are listed. Choose both to enter
            points.
          </p>
        )}
        <label className="field">
          Points earned{task ? ' (out of ' + task.maxPoints + ')' : ''}
          <input
            disabled={!task || !student || !isAssigned(student, task)}
            type="number"
            min="0"
            max={task?.maxPoints}
            step="any"
            placeholder="0"
            required
            value={points}
            onChange={(e) => {
              setError('')
              const value = e.target.value
              setDrafts((previous) => new Map(previous).set(pairKey, value))
            }}
          />
        </label>
        {task && points !== '' && Number(points) >= 0 && Number(points) <= task.maxPoints && (
          <p className="insHelp">
            Percentage:{' '}
            <strong>{gradePercent({ points: Number(points), studentId, taskId }, task)}</strong>
          </p>
        )}
        {error && (
          <div role="alert" className="insError">
            {error}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || !task || !student || !isAssigned(student, task)}
          >
            {current ? 'Save changes' : 'Add grade'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Gradebook() {
  const { data, scope, setCourseId, save, navigate, risks, notify } = useWorkspace()
  const [link, setLink] = useState(() => readGradeLink(query(), history.state?.gradebook?.overflow))
  const { focusCourse: focusId, tab } = link
  const focus = data.courses.find((c) => c.id === focusId)
  function changeLink(patch: Partial<typeof link>) {
    setLink((previous) => ({ ...previous, ...patch }))
  }
  // Free-text searches can contain names or email addresses. Keep them out of URLs.
  const [gradeSearch, setGradeSearch] = useState<string>(() =>
    typeof history.state?.gradebook?.search === 'string' ? history.state.gradebook.search : '',
  )
  const [taskSearch, setTaskSearch] = useState<string>(() =>
    typeof history.state?.gradebook?.taskSearch === 'string'
      ? history.state.gradebook.taskSearch
      : '',
  )
  const search = tab === 'grades' ? gradeSearch : taskSearch
  const [status, setStatus] = useState(() => readStatuses(history.state?.gradebook?.status))
  const [order, setOrder] = useState(() => parseGradeOrder(history.state?.gradebook?.order))
  // Browser history preserves the correct selections on refresh, Back, Forward
  // and conflict recovery. Fresh links from elsewhere start with their own scope.
  useEffect(() => {
    const overflow = {}
    const queryString = writeGradeLink(query(), link, overflow)
    const path = location.pathname + (queryString ? '?' + queryString : '') + location.hash
    const gradebook = { overflow, search: gradeSearch, taskSearch, status, order }
    history.replaceState({ ...history.state, gradebook }, '', path)
  }, [link, gradeSearch, taskSearch, status, order])

  const {
    unavailableCourse,
    defaultTaskCourse,
    roster,
    students,
    tasks,
    activeTasks,
    taskIds,
    studentIds,
    unavailableStudents,
    unavailableTasks,
  } = useMemo(() => gradeScope(data, scope, link), [data, scope, link])
  const studentFilter = studentIds.length && students.length === 1 ? students[0] : undefined
  const taskFilter = taskIds.length && activeTasks.length === 1 ? activeTasks[0] : undefined
  const missingStudent = studentIds.length > 0 && !students.length
  const missingTask = taskIds.length > 0 && !activeTasks.length
  const unavailable = unavailableCourse || missingStudent || missingTask
  const courseLabel = (cid: string) => data.courses.find((c) => c.id === cid)?.code
  const zone = deviceZone()
  const taskLabel = useMemo(() => gradeTaskLabels(data), [data.tasks, data.courses, zone])
  const studentOptions = useMemo(
    () => roster.map((s) => ({ id: s.id, name: s.name, detail: s.email })),
    [roster],
  )
  const taskOptions = useMemo(
    () =>
      tasks.map((t) => {
        const course = data.courses.find((c) => c.id === t.courseId)
        return {
          id: t.id,
          name: t.title,
          group: t.kind,
          keywords: course?.name,
          detail: [course?.code, t.kind, taskDescription(t, data.tasks)].join(' · '),
        }
      }),
    [tasks, data.courses, data.tasks, zone],
  )
  const entry = useMemo(() => eligibleGradeChoices(students, activeTasks), [students, activeTasks])
  const canCreateTask = !unavailable && !!defaultTaskCourse
  const canGrade = !unavailable && entry.students.length > 0 && entry.tasks.length > 0
  const defaultTarget = (): GradeTarget => ({
    studentId: studentFilter?.id ?? '',
    taskId: taskFilter?.id ?? '',
    lockStudent: !!studentFilter,
  })
  const [edit, setEdit] = useState<Task | 'new' | undefined>(() =>
    canCreateTask && query().has('new') ? 'new' : undefined,
  )
  const [target, setTarget] = useState<GradeTarget | undefined>(() =>
    !edit && canGrade && query().has('grade') ? defaultTarget() : undefined,
  )
  const [confirm, setConfirm] = useState<Confirmation>()
  const { grades } = useMemo(() => gradeInfo(data), [data])
  useEffect(() => {
    if (!unavailable) return
    setEdit(undefined)
    setTarget(undefined)
    setConfirm(undefined)
  }, [unavailable])
  // Re-evaluate deadlines at the next relevant instant, including local midnight.
  const [clock, setClock] = useState(Date.now)
  const trackDates = tab === 'grades' && deadlines.some((d) => status.includes(d))
  useEffect(() => {
    if (!trackDates) return
    const now = Date.now()
    const midnight = new Date(now).setHours(24, 0, 0, 0)
    let next = midnight
    for (const t of activeTasks) {
      const due = Date.parse(t.due)
      if (due > now && due < next) next = due
    }
    const refresh = () => setClock(Date.now())
    const timer = window.setTimeout(refresh, Math.max(1, next - now + 1))
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [trackDates, clock, activeTasks, zone])
  const rows = useMemo(() => {
    if (tab !== 'grades' || unavailable) return []
    const result = gradeRows(
      students,
      activeTasks,
      grades,
      gradeSearch,
      status,
      Date.now(),
      data.tasks,
    )
    return sortGrades(result, order, data.courses, risks)
  }, [
    activeTasks,
    students,
    unavailable,
    grades,
    gradeSearch,
    order,
    status,
    tab,
    data.courses,
    data.tasks,
    risks,
    clock,
    zone,
  ])
  const taskRows = tasks.filter((t) =>
    taskMatches(
      t,
      data.courses.find((c) => c.id === t.courseId),
      taskSearch,
      data.tasks,
    ),
  )
  const filters = JSON.stringify([scope.ids, scope.match, link, search, status, unavailable])
  const base = [scope.ids, scope.match, link.student, focusId]
  const gradePage = usePage(
    rows,
    JSON.stringify([...base, link.task, gradeSearch, status, order]),
    'grades',
    tab === 'grades' && !unavailable,
  )
  const taskPage = usePage(
    taskRows,
    JSON.stringify([...base, taskSearch]),
    'tasks',
    tab === 'tasks' && !unavailable,
  )
  const recorded = rows.filter((r) => r.g)
  const selection = useSelection(recorded.map((v) => v.key))
  // Filtering, enrollment changes or a deadline transition can invalidate
  // the previous bulk selection. Sorting alone leaves its membership intact.
  const membership = trackDates ? JSON.stringify(recorded.map((v) => v.key).sort()) : ''
  useEffect(() => {
    selection.clear()
    setConfirm(undefined)
  }, [filters, membership])
  function resetList() {
    setGradeSearch('')
    setStatus([])
    setOrder('recorded')
  }
  const hasFilters =
    search ||
    studentIds.length ||
    scope.ids.length ||
    focus ||
    (tab === 'grades' && (taskIds.length || status.length || order !== 'recorded'))
  const clearFilters = !!hasFilters && (
    <button
      className="insLink"
      onClick={() => {
        if (tab === 'grades') resetList()
        else setTaskSearch('')
        changeLink({
          student: null,
          ...(tab === 'grades' ? { task: null } : {}),
          focusCourse: null,
        })
        setCourseId('all')
      }}
    >
      Clear filters
    </button>
  )
  function openGrades(id: string) {
    resetList()
    changeLink({ task: id, tab: 'grades' })
  }
  function deleteGrades(keys: string[]) {
    if (unavailable) return
    const requested = new Set(keys)
    const chosen = recorded.filter((r) => requested.has(r.key))
    const keySet = new Set(chosen.map((r) => r.key))
    const n = chosen.length
    if (!n) return
    setConfirm({
      title: n === 1 ? 'Delete grade?' : 'Delete ' + labelCount(n, 'grade') + '?',
      label: n === 1 ? 'Delete grade' : 'Delete ' + labelCount(n, 'grade'),
      bulk: n > 1,
      detail: (
        <>
          <strong>These scores will be permanently removed.</strong>
          <ul className="insDeleteList">
            {chosen.map(({ key, t, s, g }) => (
              <li key={key}>
                {studentLabel(s, data.students)} · {courseLabel(t.courseId)} · {t.title} ·{' '}
                {taskDescription(t, data.tasks)} ({g?.points}/{t.maxPoints})
              </li>
            ))}
          </ul>
          <p>Students and tasks will stay in the gradebook. Risk estimates will be recalculated.</p>
        </>
      ),
      action: async () => {
        // A deadline may have passed while this tab was suspended with a
        // confirmation open. Recheck before committing a destructive action.
        if (trackDates) {
          const now = Date.now()
          const visible = new Set(
            gradeRows(students, activeTasks, grades, gradeSearch, status, now, data.tasks)
              .filter((r) => r.g)
              .map((r) => r.key),
          )
          if (chosen.some(({ key }) => !visible.has(key))) {
            setClock(now)
            selection.clear()
            notify('A deadline changed the results. Review the grades before deleting.')
            return true
          }
        }
        const ok = await save(
          (d) => {
            d.grades = d.grades.filter((g) => !keySet.has(keyOf(g)))
          },
          'Deleted ' + labelCount(n, 'grade'),
        )
        if (ok) selection.clear()
        return ok
      },
    })
  }
  function deleteTask(t: Task) {
    const scores = data.grades.filter((g) => g.taskId === t.id)
    const n = scores.length
    const visible = new Set(students.map((s) => s.id))
    const hidden = scores.filter((g) => !visible.has(g.studentId)).length
    setConfirm({
      title: 'Delete task?',
      label: 'Delete task',
      bulk: n > 0,
      detail: (
        <>
          <strong>
            {courseLabel(t.courseId)} · {t.title}
          </strong>
          <p>
            {t.kind} · {taskDescription(t, data.tasks)}
          </p>
          <p>
            This permanently removes the task for the entire course
            {n > 0 && ' and deletes ' + labelCount(n, 'grade')}
            {hidden > 0 && ', including ' + hidden + ' outside the current filter'}. Linked study
            plans and alerts will be kept without the task. This permanently deletes the task’s risk
            reminder email history and delivery receipts. Inbox messages and replies are kept.
          </p>
        </>
      ),
      action: async () => {
        const ok = await save((d) => {
          unlinkDeletedTask(d, t.id)
          d.tasks = d.tasks.filter((k) => k.id !== t.id)
          d.grades = d.grades.filter((g) => g.taskId !== t.id)
          for (const student of Object.keys(d.completed))
            d.completed[student] = d.completed[student].filter((task) => task !== t.id)
          clearTaskReads(
            d,
            d.students.map((s) => s.id),
            [t.id],
          )
        }, 'Task deleted')
        if (ok)
          setLink((previous) => {
            const ids = gradeIds(previous.task)
            return ids.includes(t.id)
              ? { ...previous, task: gradeChoice(ids.filter((id) => id !== t.id)) }
              : previous
          })
        return ok
      },
    })
  }
  let recovery: ReactNode = null
  if (unavailableCourse) {
    recovery = (
      <div role="alert">
        <NoRows
          title="Course focus unavailable"
          note={
            focus
              ? focus.code +
                ' is outside the selected courses. Choose which course selection to use.'
              : 'This course link is invalid or the course has been removed. Remove the focus to use the current course selection.'
          }
        >
          {focus && (
            <button className="btn primary" onClick={() => setCourseId(focus.id)}>
              Show {focus.code} only
            </button>
          )}
          <button
            className={focus ? 'btn' : 'btn primary'}
            onClick={() => changeLink({ focusCourse: null })}
          >
            Remove course focus
          </button>
        </NoRows>
      </div>
    )
  } else if (unavailable) {
    const excluded = missingStudent
      ? data.students.find((s) => studentIds.includes(s.id))
      : undefined
    const excludedTask =
      !missingStudent &&
      data.tasks.find(
        (t) =>
          taskIds.includes(t.id) &&
          (!studentIds.length || students.some((s) => isAssigned(s, t))) &&
          (!includesCourse(scope, t.courseId) || (focus && t.courseId !== focus.id)),
      )
    const multiple = missingStudent ? studentIds.length > 1 : taskIds.length > 1
    recovery = (
      <div role="alert">
        <NoRows
          title={missingStudent ? 'Student unavailable' : 'Task unavailable'}
          note={
            multiple
              ? missingStudent
                ? 'None of the selected students are available in this roster. Review the course or student selection.'
                : 'None of the selected tasks are available for these students and courses.'
              : excluded
                ? studentLabel(excluded, data.students) + ' is outside the selected courses.'
                : excludedTask
                  ? excludedTask.title + ' is outside the selected courses.'
                  : missingStudent
                    ? 'This student link is invalid or the student has been removed from the roster.'
                    : 'This task was removed or is unavailable for the selected student or courses.'
          }
        >
          {excluded || excludedTask ? (
            <button
              className="btn primary"
              onClick={() => {
                changeLink({ focusCourse: null })
                setCourseId('all')
              }}
            >
              Clear course filters
            </button>
          ) : missingStudent ? (
            <button className="btn primary" onClick={() => navigate('/students')}>
              View students
            </button>
          ) : (
            <button className="btn primary" onClick={() => changeLink({ task: null })}>
              Clear task filter
            </button>
          )}
          {(missingStudent ||
            (missingTask &&
              studentIds.length > 0 &&
              data.tasks.some((t) => taskIds.includes(t.id)))) && (
            <button className="btn" onClick={() => changeLink({ student: null })}>
              Clear student filter
            </button>
          )}
          {excludedTask && (
            <button className="btn" onClick={() => changeLink({ task: null })}>
              Clear task filter
            </button>
          )}
        </NoRows>
      </div>
    )
  }
  return (
    <div className="insPage">
      <div className="pageHead">
        <div>
          <h1>Gradebook</h1>
          <p>
            {studentFilter
              ? (tab === 'tasks' ? 'Showing tasks for ' : 'Showing grades for ') +
                studentLabel(studentFilter, data.students)
              : studentIds.length && !unavailableCourse
                ? (tab === 'tasks' ? 'Showing tasks for ' : 'Showing grades for ') +
                  labelCount(students.length, 'selected student')
                : 'Set tasks and record individual scores for each course.'}
          </p>
        </div>
        <div className="insRow">
          <button
            className="btn"
            disabled={!canCreateTask}
            title={
              !canCreateTask ? 'Choose an active course for the selected students.' : undefined
            }
            onClick={() => setEdit('new')}
          >
            <Plus size={17} />
            Add task
          </button>
          <button
            className="btn primary"
            disabled={!canGrade}
            title={!canGrade ? 'Select a course with an eligible student and task.' : undefined}
            onClick={() => setTarget(defaultTarget())}
          >
            <GraduationCap size={18} />
            Add grade
          </button>
        </div>
      </div>
      {!data.courses.length && (
        <p className="insWarning">
          Add or restore a course before creating new records.{' '}
          <button className="insLink" onClick={() => navigate('/courses')}>
            Open Courses
          </button>
        </p>
      )}
      <section className="panel insPanel">
        <div className="insGradeBar">
          <div className="insTabs">
            {(['grades', 'tasks'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={tab === k}
                onClick={() => {
                  if (tab !== k) {
                    changeLink({ tab: k })
                  }
                }}
              >
                {k === 'grades' ? 'Grades' : 'Tasks'}
              </button>
            ))}
          </div>
          {focus && !unavailableCourse && (
            <button
              className="insLink"
              onClick={() => changeLink({ focusCourse: null })}
              aria-label={'Remove ' + focus.code + ' focus'}
            >
              {focus.code} only ×
            </button>
          )}
          <CourseFilter />
        </div>
        {recovery ?? (
          <>
            {(unavailableStudents > 0 || unavailableTasks > 0) && (
              <div className="insBar insPartial" role="status">
                <span>
                  {[
                    unavailableStudents ? labelCount(unavailableStudents, 'selected student') : '',
                    unavailableTasks ? labelCount(unavailableTasks, 'selected task') : '',
                  ]
                    .filter(Boolean)
                    .join(' and ')}{' '}
                  unavailable in this view. Showing the remaining selection.
                </span>
                <button
                  className="insLink"
                  onClick={() =>
                    changeLink({
                      ...(unavailableStudents
                        ? { student: gradeChoice(students.map((s) => s.id)) }
                        : {}),
                      ...(unavailableTasks
                        ? { task: gradeChoice(activeTasks.map((t) => t.id)) }
                        : {}),
                    })
                  }
                >
                  Remove unavailable
                </button>
              </div>
            )}
            {tab === 'grades' ? (
              <>
                <div className="insBar insGradeFilters">
                  <Finder
                    label="Find student or task"
                    value={gradeSearch}
                    change={setGradeSearch}
                  />
                  <GradePicker
                    kind="student"
                    options={studentOptions}
                    selected={studentIds}
                    change={(ids) => changeLink({ student: gradeChoice(ids) })}
                  />
                  <GradePicker
                    kind="task"
                    options={taskOptions}
                    selected={taskIds}
                    change={(ids) => changeLink({ task: gradeChoice(ids) })}
                  />
                  <GradeStatusFilter selected={status} change={setStatus} />
                  <GradeSort value={order} change={setOrder} />
                </div>
                <div className="insMeta">
                  <span>
                    {recorded.length} of {rows.length} graded ·{' '}
                    {averageGrade(recorded.map((r) => r.value!))} average
                  </span>
                  {clearFilters}
                </div>
                <SelectionBar
                  count={selection.selected.length}
                  noun="grade"
                  clear={selection.clear}
                  remove={() => deleteGrades(selection.selected)}
                />
                {gradePage.rows.length ? (
                  <div className="tableWrap">
                    <table className="insTable insGradeRows">
                      <thead>
                        <tr>
                          <th className="insTick">{selection.master('grades')}</th>
                          <th>Student</th>
                          <th>Task</th>
                          <th>Due date</th>
                          <th>Points</th>
                          <th>Score</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {gradePage.rows.map(({ s, t, g, key }) => {
                          const name = studentLabel(s, data.students)
                          const pairLabel = name + ' · ' + taskLabel(t)
                          const open = () =>
                            setTarget({
                              studentId: s.id,
                              taskId: t.id,
                              fixed: true,
                            })
                          return (
                            <tr key={key}>
                              <td className="insTick">{g && selection.box(key, pairLabel)}</td>
                              <td>
                                <button
                                  className="insLink"
                                  aria-label={'Filter by ' + pairLabel}
                                  onClick={() => changeLink({ student: s.id })}
                                >
                                  {name}
                                </button>
                              </td>
                              <td>
                                <strong>{t.title}</strong>
                                <small>
                                  {courseLabel(t.courseId)} · {t.kind}
                                  {taskQualifier(t, data.tasks)}
                                </small>
                                {awaitingGrade(data, s.id, t.id, g) && (
                                  <small className="insCompleted">Student marked complete</small>
                                )}
                              </td>
                              <td>{dateLabel(t.due)}</td>
                              <td>{g ? g.points + ' / ' + t.maxPoints : '—'}</td>
                              <td>
                                {g ? (
                                  <b>{gradePercent(g, t)}</b>
                                ) : (
                                  <span className="insTag">Ungraded</span>
                                )}
                              </td>
                              <td>
                                {g ? (
                                  <div className="insRow">
                                    <IconAction label={'Edit grade for ' + pairLabel} action={open}>
                                      <Pencil size={16} />
                                    </IconAction>
                                    <IconAction
                                      danger
                                      label={'Delete grade for ' + pairLabel}
                                      action={() => deleteGrades([key])}
                                    >
                                      <Trash2 size={16} />
                                    </IconAction>
                                  </div>
                                ) : (
                                  <button
                                    className="insLink"
                                    aria-label={'Add grade for ' + pairLabel}
                                    onClick={open}
                                  >
                                    Add grade
                                  </button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : !students.length ? (
                  <NoRows
                    title="No matching students"
                    note="Adjust the course filter or enroll a student to begin grading."
                  >
                    <button
                      disabled={!data.courses.length}
                      className="btn"
                      onClick={() => navigate('/students?new=1')}
                    >
                      Add student
                    </button>
                  </NoRows>
                ) : (
                  <NoRows
                    title={tasks.length ? 'No matching grades' : 'No tasks found'}
                    note={
                      tasks.length ? 'Try clearing the filters.' : 'Create a task to record scores.'
                    }
                  />
                )}
                {gradePage.nav}
              </>
            ) : (
              <>
                <div className="insBar">
                  <Finder
                    value={taskSearch}
                    change={setTaskSearch}
                    label="Find a task, type or course"
                  />
                  <span className="insHelp">{labelCount(taskRows.length, 'task')}</span>
                  {clearFilters}
                </div>
                {studentIds.length > 0 && (
                  <div className="insMeta">
                    Task edits and deletions apply to the entire course.
                  </div>
                )}
                {taskPage.rows.length ? (
                  <div className="tableWrap">
                    <table className="insTable insTaskRows">
                      <thead>
                        <tr>
                          <th>Task</th>
                          <th>Course</th>
                          <th>Due date</th>
                          <th>Points</th>
                          <th>Graded</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {taskPage.rows.map((t) => {
                          const eligible = students.filter((s) => isAssigned(s, t))
                          const count = eligible.length
                          const recorded = eligible.filter((s) =>
                            grades.has(keyOf({ studentId: s.id, taskId: t.id })),
                          ).length
                          return (
                            <tr key={t.id}>
                              <td>
                                <button
                                  className="insLink"
                                  aria-label={taskLabel(t)}
                                  onClick={() => openGrades(t.id)}
                                >
                                  {t.title}
                                </button>
                                <small>
                                  {t.kind}
                                  {taskQualifier(t, data.tasks)}
                                </small>
                              </td>
                              <td>{courseLabel(t.courseId)}</td>
                              <td>{dateLabel(t.due)}</td>
                              <td>{t.maxPoints}</td>
                              <td>
                                <button
                                  className="insLink"
                                  aria-label={
                                    recorded + ' of ' + count + ' graded · ' + taskLabel(t)
                                  }
                                  onClick={() => openGrades(t.id)}
                                >
                                  {recorded} of {count}
                                </button>
                                <div className="insProgress">
                                  <i
                                    style={{
                                      width: progress(count, recorded) + '%',
                                    }}
                                  />
                                </div>
                              </td>
                              <td>
                                <div className="insRow">
                                  <IconAction
                                    label={'Edit task ' + taskLabel(t)}
                                    action={() => setEdit(t)}
                                  >
                                    <Pencil size={16} />
                                  </IconAction>
                                  <IconAction
                                    danger
                                    label={'Delete task ' + taskLabel(t)}
                                    action={() => deleteTask(t)}
                                  >
                                    <Trash2 size={16} />
                                  </IconAction>
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <NoRows title="No tasks found" note="Try adjusting your search or add a task." />
                )}
                {taskPage.nav}
              </>
            )}
          </>
        )}
      </section>
      {!unavailable && edit && (
        <TaskEditor
          students={students}
          original={edit === 'new' ? undefined : edit}
          defaultCourse={taskFilter?.courseId ?? focus?.id ?? defaultTaskCourse}
          close={(t) => {
            setEdit(undefined)
            if (
              t &&
              edit === 'new' &&
              (!studentIds.length || students.some((s) => isAssigned(s, t)))
            ) {
              if (focus && focus.id !== t.courseId) changeLink({ focusCourse: null })
              openGrades(t.id)
            }
          }}
        />
      )}
      {!unavailable && target && (
        <GradeEditor
          initial={target}
          roster={entry.students}
          tasks={entry.tasks}
          close={(grade) => {
            setTarget(undefined)
            if (grade && !target.fixed) {
              resetList()
              changeLink({
                tab: 'grades',
                task: taskIds.length > 1 ? link.task : grade.taskId,
                student: studentIds.length > 1 ? link.student : grade.studentId,
                focusCourse: focus && tasks.some((t) => t.id === grade.taskId) ? focus.id : null,
              })
            }
          }}
        />
      )}
      {!unavailable && confirm && <Confirm info={confirm} close={() => setConfirm(undefined)} />}
    </div>
  )
}
