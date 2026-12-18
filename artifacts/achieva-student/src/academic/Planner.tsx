import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlarmClock,
  SlidersHorizontal,
  Bell,
  BellPlus,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  GraduationCap,
  Mail,
  MailOpen,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { meetingsForDay } from './class-meetings'
import { scheduleIssues } from './planner-conflicts'
import { repeatStarts, followingPlans, shiftedStarts, saveSeries } from './plan-series'
import { CourseFilter } from './CourseFilter'
import { includesCourse } from './course-scope'
import { Modal, useWorkspace } from './workspace'
import {
  calendarView,
  localDay,
  studyWeek,
  monthDays,
  moveCalendar,
  plannerDate,
  plannerPath,
  editorTime,
  suggestedStart,
  repeatedTimes,
  deadlineWarning,
  sessionDetails,
  sessionWhen,
} from './planner-time'
import { courseLabels, signalTaskLabels } from './signal-task-labels'
import { deviceZone, taskQualifier } from './task-details'
import { alertLabels } from './alert-labels'
import { alertFilters, alertVisit, markScope, restoredFilter, type AlertFilter } from './alert-navigation'
import {
  dateLabel,
  id,
  isAssigned,
  localInput,
  kinds,
  maxStudyMinutes,
  type Data,
  type Plan,
  type Reminder,
  type Student,
  type Task,
} from './types'
import {
  alertsFor,
  assignedTasks,
  editorTask,
  gradedIds,
  isPlanReminder,
  linkedId,
  linkedReminder,
  removePlans,
  reminderCourse,
  reminderReadAt,
  saveReminder,
  setPlanDone,
  type AlertItem,
} from './plan-actions'
export { unreadAlerts } from './plan-actions'
import { checklistDefaults, dueWindows, taskOrders, taskResults } from './checklist'
import './planner.css'
import './study-tools.css'

const dayText = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
// A repeated minute needs its zone even when the other session is filtered
// out. Show both zones when the interval itself crosses a clock change.
function timeText(date: Date, other?: Date) {
  const showZone =
    (other && date.getTimezoneOffset() !== other.getTimezoneOffset()) ||
    repeatedTimes(date).length > 0
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: showZone ? 'short' : undefined,
  })
}
const shift = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12)
const duration = (minutes: number) =>
  minutes < 60
    ? minutes + ' min'
    : Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')

// Match Risk signals even when a completed task no longer appears in the checklist.
function useTaskLabels({ tasks, courses }: Data) {
  const zone = deviceZone()
  return useMemo(() => signalTaskLabels(tasks, courses), [tasks, courses, zone])
}

function useClock() {
  // The workspace re-renders at exact task deadlines. Read that instant on
  // every render and keep a heartbeat for personal alerts between deadlines.
  const [, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 15000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return Date.now()
}

function setRead(draft: Data, sid: string, item: AlertItem, read: boolean) {
  if (item.reminder) {
    const r = draft.reminders.find((r) => r.studentId === sid && r.id === item.id)
    if (r) r.read = read
  } else if (read) {
    if (!draft.dismissed.includes(item.id)) draft.dismissed.push(item.id)
  } else draft.dismissed = draft.dismissed.filter((k) => k !== item.id)
}

function Tool({
  label,
  onClick,
  children,
  danger = false,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  danger?: boolean
}) {
  const { busy } = useWorkspace()
  return (
    <button
      type="button"
      className={'study-tool' + (danger ? ' remove' : '')}
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="study-empty">
      <CircleCheck size={24} />
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  )
}

type Editor = {
  type: 'plan' | 'reminder'
  item?: Plan | Reminder
  task?: Task
  date?: Date
  remove?: boolean
}
type EditorProps = { student: Student; editor: Editor; close: (saved?: Date) => void }

const newTitleLimit = 100
const titleSegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function suggestedTitle(task: Task) {
  const text = 'Study for ' + task.title
  if (text.length <= newTitleLimit) return text
  // maxLength counts UTF-16 units. Drop the whole first grapheme that won't fit.
  const cut = titleSegments.segment(text).containing(newTitleLimit)!
  return text.slice(0, cut.index).trimEnd()
}

// A custom title can mention multiple assignments. Only the exact suggested
// wording already identifies the linked assignment by its full name.
function linkedTitle(title: string, task: Task, qualifier: string) {
  if (title !== 'Study for ' + task.title) return ' · Task ' + task.title
  return qualifier ? '' : ' · Linked task'
}

function EditItem({ student, editor, close }: EditorProps) {
  const { save, data, scope, setCourseId, busy, catalog } = useWorkspace()
  const zone = deviceZone()
  const labels = useMemo(() => alertLabels(data, student, catalog), [data, student, catalog, zone])
  const taskLabel = labels.describe
  const planMode = editor.type === 'plan'
  const plan = editor.item && 'start' in editor.item ? editor.item : undefined
  const reminder = editor.item && 'at' in editor.item ? editor.item : undefined
  const related = plan && linkedReminder(data, plan)
  const names = labels.courses
  const sourcePlan = reminder && data.plans.find((p) => isPlanReminder(p, reminder))
  const reminderRef = reminder && labels.references.get(reminder.id)
  const originalTime = plan?.start ?? reminder?.at
  const identity = plan
    ? sessionDetails(
        data.plans.filter((p) => p.studentId === student.id),
        names,
      )(plan, true)
    : undefined
  const courses = data.courses.filter((c) => student.courseIds.includes(c.id))
  const [course, setCourse] = useState(() => {
    if (reminder) return reminderCourse(reminder, assignedTasks(data, student)) ?? ''
    if (editor.item) return editor.item.courseId ?? ''
    if (editor.task) return editor.task.courseId
    const selected = scope.ids.find((id) => courses.some((c) => c.id === id))
    return selected ?? (planMode ? (courses[0]?.id ?? '') : '')
  })
  const [taskId, setTask] = useState(editor.item?.taskId ?? editor.task?.id ?? '')
  const detaching = sourcePlan &&
    (course !== sourcePlan.courseId || taskId !== (sourcePlan.taskId ?? ''))
  const paused = sourcePlan?.done && !detaching
  const grades = gradedIds(data, student.id)
  const completed = new Set(data.completed[student.id] ?? [])
  const closed = (task: Task) => grades.has(task.id) || completed.has(task.id)
  const taskOptions = data.tasks
    .filter((t) => t.courseId === course && isAssigned(student, t))
    .sort(
      (a, b) =>
        Number(closed(a)) - Number(closed(b)) ||
        (closed(a) ? -1 : 1) * (Date.parse(a.due) - Date.parse(b.due)),
    )
  const task = taskOptions.find((t) => t.id === taskId)
  const [title, setTitle] = useState(
    () => editor.item?.title ?? (editor.task ? suggestedTitle(editor.task) : ''),
  )
  // Keep the suggested instant, including its offset, for the lifetime of this editor.
  const [initialTime] = useState(() => originalTime ?? suggestedStart(editor.date).toISOString())
  // The instant belongs to the draft. Reformat it on a zone change without
  // interpreting an old wall clock value in the device's new time zone.
  const [time, setTime] = useState(() => ({ instant: initialTime, input: '', prior: initialTime }))
  const [minutes, setMinutes] = useState(String(plan?.minutes ?? 45))
  const [chosenLead, setLead] = useState<string>()
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'weekly'>('none')
  const [occurrences, setOccurrences] = useState('4')
  const [apply, setApply] = useState('this')
  const [error, setError] = useState('')
  const noun = planMode ? 'study plan' : 'alert'
  const sid = student.id
  const [itemKey] = useState(() => editor.item?.id ?? id())
  // If both the save response and verification read disappear, a retry must
  // propose the same records. Keep generated IDs only for this open editor.
  const draftIds = useRef(new Map<string, string>())
  function draftId(key: string) {
    const ids = draftIds.current
    if (!ids.has(key)) ids.set(key, id())
    return ids.get(key)!
  }
  const at = new Date(time.instant)
  const when = Number.isFinite(+at) ? localInput(at) : time.input
  const repeated = repeatedTimes(at)
  const warning = task
    ? deadlineWarning(+at, planMode ? Number(minutes) : 0, Date.parse(task.due))
    : ''
  const validSlot =
    Number.isFinite(+at) &&
    Number.isInteger(+minutes) &&
    +minutes >= 1 &&
    +minutes <= maxStudyMinutes
  // Only the default depends on scope. A deliberate interval or removal survives scope changes.
  const lead = chosenLead ?? (related || apply === 'following' ? 'keep' : 'none')
  const delta =
    lead === 'keep'
      ? related && plan
        ? Date.parse(plan.start) - Date.parse(related.at)
        : 0
      : Number(lead) * 60000
  const alarm =
    lead !== 'none' && (lead !== 'keep' || related) && validSlot ? new Date(+at - delta) : undefined
  const finish = validSlot ? new Date(+at + Number(minutes) * 60000) : undefined
  const following = plan ? followingPlans(data.plans, plan) : []
  const originals = plan ? (apply === 'following' ? following : [plan]) : []
  const originalIds = new Set(originals.map((p) => p.id))
  const alertCount = originals.filter((p) => linkedReminder(data, p)).length
  let starts: Date[] = []
  let dateError = ''
  if (planMode && !editor.remove && validSlot) {
    try {
      starts = plan
        ? shiftedStarts(originals, plan, at)
        : repeatStarts(at, repeat, Number(occurrences))
    } catch (reason) {
      dateError = reason instanceof Error ? reason.message : 'Check the repeating dates.'
    }
  }
  const conflicts =
    starts.length && !plan?.done
      ? scheduleIssues(data, student, starts, +minutes, originals, task?.id)
      : []
  const pastDeadline = task
    ? starts.filter((date) => deadlineWarning(+date, +minutes, Date.parse(task.due))).length
    : 0
  const applyControl = plan && following.length > 1 && (
    <label className="field">
      Apply to
      <select value={apply} onChange={(e) => setApply(e.target.value)}>
        <option value="this">This session only</option>
        <option value="following">
          This and following unfinished sessions ({following.length})
        </option>
      </select>
    </label>
  )
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setError('')
    if (editor.remove && editor.item) {
      const key = editor.item.id
      const ok = await save(
        (d) => {
          if (planMode) removePlans(d, sid, (p) => originalIds.has(p.id), undefined, draftId)
          else d.reminders = d.reminders.filter((r) => r.studentId !== sid || r.id !== key)
        },
        planMode ? 'Study plan deleted' : 'Alert deleted',
      )
      if (ok) close()
      return
    }
    if (!title.trim()) return setError('Enter a title.')
    if (!Number.isFinite(+at)) return setError('Choose a valid local date and time.')
    if (
      planMode &&
      (!course || !Number.isInteger(+minutes) || +minutes < 1 || +minutes > maxStudyMinutes)
    )
      return setError('Choose a course and enter 1 to 1440 minutes.')
    if (planMode && (!starts.length || dateError))
      return setError(dateError || 'Check the repeating dates.')
    const start = at.toISOString()
    const key = itemKey
    const name = title.trim()
    const ok = await save(
      (d) => {
        if (planMode) {
          const updated: Plan = {
            id: key,
            seriesId: plan?.seriesId,
            studentId: sid,
            courseId: course,
            taskId: task?.id,
            title: name,
            start,
            minutes: +minutes,
            done: d.plans.find((p) => p.id === key && p.studentId === sid)?.done ?? false,
          }
          saveSeries(
            d,
            updated,
            starts,
            originals,
            lead === 'none'
              ? undefined
              : {
                  leadMs: delta,
                  title: name,
                  keep: lead === 'keep',
                },
            draftId,
          )
        } else {
          saveReminder(d, {
            id: key,
            studentId: sid,
            title: name,
            courseId: course || undefined,
            taskId: task?.id,
            at: start,
            read: reminderReadAt(reminder, +at),
          }, draftId)
        }
      },
      planMode ? 'Study plan saved' : 'Alert saved',
      {
        kind: 'study',
        studentId: sid,
        courseId: course || undefined,
        taskId: task?.id,
        editor: editor.type,
        itemId: editor.item?.id,
        saveId: key,
        following: planMode && apply === 'following',
      },
    )
    if (ok) {
      if (course && !includesCourse(scope, course)) setCourseId('all')
      close(at)
    }
  }
  return (
    <Modal
      wide={planMode && !editor.remove}
      title={(editor.remove ? 'Delete ' : editor.item ? 'Edit ' : 'Add ') + noun}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form
        className={'study-editor' + (planMode && !editor.remove ? ' session-editor' : '')}
        onSubmit={submit}
      >
        {editor.remove ? (
          <>
            {applyControl}
            <p>
              {originals.length > 1 ? (
                <>
                  Delete <strong>{originals.length} unfinished sessions</strong> from{' '}
                  {sessionWhen(plan!.start)} through{' '}
                  {sessionWhen(originals[originals.length - 1].start)} and {alertCount} linked{' '}
                  {alertCount === 1 ? 'alert' : 'alerts'}?
                </>
              ) : (
                <>
                  Delete <strong>{editor.item?.title}</strong>
                  {related ? ' and its linked alert' : ''}?
                </>
              )}
              {identity && (
                <>
                  <br />
                  {identity}
                </>
              )}
              {reminder && (
                <>
                  <br />
                  {names.get(course) ?? 'Personal'} · {sessionWhen(reminder.at)}
                  {reminderRef}
                </>
              )}
              {sourcePlan && (
                <>
                  <br />
                  Linked study plan · {sourcePlan.title} · {sessionWhen(sourcePlan.start)}
                  <br />
                  Only the reminder will be deleted. The study plan will stay in Planner.
                </>
              )}
              {task && (
                <>
                  <br />
                  Linked task · {task.title}
                  {taskLabel(task).qualifier}
                </>
              )}
              <br />
              This action cannot be undone.
            </p>
          </>
        ) : (
          <>
            {plan && <p className="session-original">Saved session · {identity}</p>}
            {reminder && (
              <p className="session-original">
                Saved alert · {sessionWhen(reminder.at)}
                {reminderRef}
                {sourcePlan && <> · Linked study plan · {sourcePlan.title}</>}
              </p>
            )}
            <label className="field">
              Title
              <input
                required
                data-initial-focus
                maxLength={editor.item ? 160 : newTitleLimit}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  setError('')
                }}
                placeholder={planMode ? 'Review problem set' : 'Bring calculator to class'}
              />
            </label>
            <div className={planMode ? 'session-pair' : ''}>
              <label className="field">
                Course{!planMode ? ' (optional)' : ''}
                <select
                  required={planMode}
                  value={course}
                  onChange={(e) => {
                    if (planMode && task && title === suggestedTitle(task)) setTitle('')
                    setCourse(e.target.value)
                    setTask('')
                  }}
                >
                  {!planMode && <option value="">Personal</option>}
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {names.get(c.id) ?? c.code} · {c.name}
                    </option>
                  ))}
                </select>
              </label>
              {detaching && (
                  <p role="status">
                    This alert will be independent of <strong>{sourcePlan.title}</strong>. Changing
                    or deleting that study plan will no longer affect this alert.
                  </p>
                )}
              {course && (
                <label className="field">
                  Task (optional)
                  <select
                    value={taskId}
                    onChange={(e) => {
                      const selected = taskOptions.find((t) => t.id === e.target.value)
                      if (planMode && (!title.trim() || (task && title === suggestedTitle(task))))
                        setTitle(selected ? suggestedTitle(selected) : '')
                      setTask(e.target.value)
                    }}
                  >
                    <option value="">No linked task</option>
                    {taskOptions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} · {taskLabel(t).due}
                        {grades.has(t.id) ? ' · Graded' : completed.has(t.id) ? ' · Completed' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className={planMode ? 'study-when' : ''}>
              <label className="field">
                {planMode ? 'Starts' : 'Alert time'}
                <input
                  type="datetime-local"
                  value={when}
                  required
                  onChange={(e) => {
                    const input = e.target.value
                    const choice = editorTime(input, time.prior)
                    const instant = Number.isFinite(+choice) ? choice.toISOString() : ''
                    setTime({ input, instant, prior: instant || time.prior })
                    setError('')
                  }}
                />
              </label>
              {planMode && (
                <label className="field">
                  Minutes
                  <input
                    type="number"
                    min={1}
                    max={maxStudyMinutes}
                    step={1}
                    required
                    value={minutes}
                    onChange={(e) => {
                      setMinutes(e.target.value)
                      setError('')
                    }}
                  />
                </label>
              )}
            </div>
            {repeated.length > 0 && (
              <label className="field">
                This time occurs twice. Choose which one to use.
                <select
                  value={at.toISOString()}
                  onChange={(e) => {
                    const instant = e.target.value
                    setTime({ input: when, instant, prior: instant })
                    setError('')
                  }}
                >
                  {repeated.map((time, i) => (
                    <option key={+time} value={time.toISOString()}>
                      {i === 0 ? 'First' : 'Second'} · {sessionWhen(time.toISOString())}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {planMode && (
              <div className="session-presets" role="group" aria-label="Quick duration">
                {[30, 45, 60, 90].map((n) => (
                  <button
                    type="button"
                    key={n}
                    aria-pressed={+minutes === n}
                    onClick={() => {
                      setMinutes(String(n))
                      setError('')
                    }}
                  >
                    {n} min
                  </button>
                ))}
                <span>Custom time in minutes above</span>
              </div>
            )}
            {task && (
              <p className={warning ? 'study-warn' : ''}>
                {warning && <span role="status">{warning} </span>}Due {sessionWhen(task.due)}.
              </p>
            )}
            {planMode && (
              <label className="field">
                In-app alert
                <select
                  value={lead}
                  onChange={(e) => setLead(e.target.value === 'keep' ? undefined : e.target.value)}
                >
                  {(related || apply === 'following') && (
                    <option value="keep">
                      {apply === 'following'
                        ? 'Keep each existing reminder'
                        : 'Keep existing reminder interval'}
                    </option>
                  )}
                  <option value="none">No alert</option>
                  <option value="0">At start time</option>
                  <option value="15">15 minutes before</option>
                  <option value="30">30 minutes before</option>
                  <option value="60">1 hour before</option>
                </select>
              </label>
            )}
            {applyControl}
            {planMode && !plan && (
              <div className="session-pair">
                <label className="field">
                  Repeat
                  <select
                    value={repeat}
                    onChange={(e) => {
                      setRepeat(e.target.value as typeof repeat)
                      setError('')
                    }}
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </label>
                {repeat !== 'none' && (
                  <label className="field">
                    Occurrences
                    <input
                      type="number"
                      min={2}
                      max={52}
                      step={1}
                      required
                      value={occurrences}
                      onChange={(e) => {
                        setOccurrences(e.target.value)
                        setError('')
                      }}
                    />
                  </label>
                )}
              </div>
            )}
            {!planMode && +at <= Date.now() && !paused && (
              <p role="status" className="study-warn">
                This alert time has passed. {reminderReadAt(reminder, +at)
                  ? 'It will stay read.' : 'It will be unread immediately after saving.'}
              </p>
            )}
            {dateError && !error && <p className="study-warn">{dateError}</p>}
            {planMode && finish && (
              <div className="session-summary" aria-live="polite">
                {starts.length > 1 && (
                  <strong>
                    {starts.length} sessions · {duration(starts.length * +minutes)} total · Last
                    start {sessionWhen(starts[starts.length - 1].toISOString())}
                  </strong>
                )}
                <div>
                  <Clock3 size={17} />{' '}
                  <span>
                    {starts.length > 1 ? 'First session ends' : 'Ends'}{' '}
                    <strong>{sessionWhen(finish.toISOString())}</strong>
                  </span>
                </div>
                {alarm && (
                  <div>
                    <Bell size={17} />{' '}
                    <span>
                      Reminder <strong>{sessionWhen(alarm.toISOString())}</strong>
                    </span>
                  </div>
                )}
                {alarm && +alarm <= Date.now() && !plan?.done && (
                  <p className="study-warn">This reminder time has already passed.</p>
                )}
              </div>
            )}
            {starts.length > 1 && pastDeadline > 0 && (
              <p className="study-warn" role="status">
                {pastDeadline} of {starts.length} sessions extend past the task deadline.
              </p>
            )}
            {!!conflicts.length && (
              <section className="study-conflicts" role="status">
                <strong>
                  {conflicts.length} schedule {conflicts.length === 1 ? 'conflict' : 'conflicts'}
                </strong>
                <p>Change the time or save to allow the overlap.</p>
                <ul>
                  {conflicts.map((c, i) => (
                    <li key={i}>
                      {c.kind} · {c.detail} · {sessionWhen(new Date(c.at).toISOString())}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p>
              Times use {Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')}.{' '}
              {planMode
                ? plan?.done && lead !== 'none'
                  ? 'This alert stays paused until you reopen the completed plan.'
                  : ''
                : paused ? 'This alert stays paused until you reopen the completed plan.'
                  : 'Reminders appear in Alerts. Only reminders without a course are kept when you leave a course.'}
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button
            type="submit"
            className={editor.remove ? 'btn danger' : 'btn primary'}
            disabled={busy}
          >
            {busy
              ? 'Saving…'
              : editor.remove
                ? 'Delete ' + noun
                : planMode
                  ? 'Save plan'
                  : 'Save alert'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type EventRow = {
  key: string
  title: string
  start: number
  finish?: number
  info: string
  label: string
  plan?: Plan
  task?: Task
  done?: boolean
}

function useEditor(type: Editor['type'], student: Student) {
  const { data } = useWorkspace()
  const [editor, changeEditor] = useState<Editor | null>(null)
  const [invalidLink, setInvalidLink] = useState(false)
  function setEditor(value: Editor | null) {
    setInvalidLink(false)
    changeEditor(value)
  }
  const query = window.location.search
  useEffect(() => {
    const params = new URLSearchParams(query)
    if (params.get('new') !== '1') return
    // Consume the deep link once without discarding the selected day on save.
    const date = type === 'plan' ? plannerDate(query) : undefined
    window.history.replaceState(
      window.history.state,
      '',
      date ? plannerPath(calendarView(query), date) : window.location.pathname,
    )
    const task = editorTask(data, student, params.getAll('task'))
    if (task === null) {
      changeEditor(null)
      setInvalidLink(true)
      return
    }
    if (type === 'reminder' || data.courses.some((c) => student.courseIds.includes(c.id)))
      setEditor({ type, task, date })
  }, [query, student.id, type])
  function dismiss() {
    setEditor(null)
  }
  return { editor, setEditor, dismiss, invalidLink }
}

export function Planner() {
  const { student } = useWorkspace()
  return student ? (
    <PlanPage key={student.id} student={student} />
  ) : (
    <Empty title="No student selected" detail="Choose a student to see their plans." />
  )
}
function PlanPage({ student }: { student: Student }) {
  const { data, scope, save, busy, navigate, risks } = useWorkspace()
  const now = useClock()
  const { editor, setEditor, dismiss, invalidLink } = useEditor('plan', student)
  const assigned = assignedTasks(data, student)
  const taskLabel = useTaskLabels(data)
  const studentPlans = data.plans.filter(
    (p) => p.studentId === student.id && (!p.taskId || assigned.has(p.taskId)),
  )
  const details = useMemo(
    () => sessionDetails(studentPlans, courseLabels(data.courses)),
    [data.plans, data.courses, data.tasks, student],
  )
  const [day, setDay] = useState(() => {
    const saved = plannerDate(window.location.search)
    if (saved) return saved
    const today = new Date()
    const next = studentPlans
      .filter((p) => !p.done && includesCourse(scope, p.courseId) && Date.parse(p.start) >= +today)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
    // Highlight a real session when one is already scheduled this week.
    const sunday = shift(today, 6 - ((today.getDay() + 6) % 7))
    return next && localDay(new Date(next.start)) <= localDay(sunday) ? new Date(next.start) : today
  })
  const [mode, setMode] = useState<string>(() => calendarView(window.location.search))
  const showAll = mode === 'all'
  function display(nextMode: string, date = day) {
    setDay(date)
    setMode(nextMode)
    window.history.replaceState(window.history.state, '', plannerPath(nextMode, date))
  }
  const [tasksDone, setTasksDone] = useState(false)
  const [showClasses, setShowClasses] = useState(true)
  const courses = data.courses.filter((c) => student.courseIds.includes(c.id))
  const visible = courses.filter((c) => includesCourse(scope, c.id))
  const code = (cid: string) => visible.find((c) => c.id === cid)?.code
  const sid = student.id
  const graded = gradedIds(data, sid)
  const marked = data.completed[sid] ?? []
  const tasks = Array.from(assigned.values())
    .filter((t) => code(t.courseId) && !graded.has(t.id))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due))
  const plans = studentPlans
    .filter((p) => code(p.courseId))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const { days, contains } = studyWeek(day)
  const weekStart = days[0]
  const calendar = mode === 'month' ? monthDays(day) : mode === 'day' ? [day] : days
  const selected = localDay(day)
  const today = localDay(new Date(now))
  const end = days[6]
  const sessions = plans.filter((p) => contains(new Date(p.start)))
  const total = sessions.reduce((n, p) => n + p.minutes, 0)
  const studied = sessions.filter((p) => p.done).reduce((n, p) => n + p.minutes, 0)
  const overdue = tasks.filter((t) => Date.parse(t.due) <= now && !marked.includes(t.id)).length
  function completePlan(p: Plan) {
    void save(
      (d) => setPlanDone(d, p.id, !p.done),
      p.done ? 'Plan reopened' : 'Study plan completed',
    )
  }
  function completeTask(t: Task) {
    const done = marked.includes(t.id)
    void save(
      (d) => {
        const previous = d.completed[sid] ?? []
        d.completed[sid] = done
          ? previous.filter((k) => k !== t.id)
          : [...new Set([...previous, t.id])]
      },
      done ? 'Task reopened' : 'Task completed',
    )
  }
  function add(task?: Task, date = !showAll && selected >= today ? day : undefined) {
    setEditor({ type: 'plan', task, date })
  }
  const events: EventRow[] = plans.map((plan) => {
    const linked = plan.taskId ? assigned.get(plan.taskId) : undefined
    const start = Date.parse(plan.start)
    return {
      key: 'p' + plan.id,
      start,
      finish: start + plan.minutes * 60000,
      label: plan.seriesId ? 'Study plan · Repeating' : 'Study plan',
      title: plan.title,
      info: [
        linked ? taskLabel(linked).course : code(plan.courseId),
        duration(plan.minutes),
        linked && linked.title + taskQualifier(linked, data.tasks),
      ]
        .filter(Boolean)
        .join(' · '),
      plan,
      done: plan.done,
    }
  })
  if (!showAll) {
    for (const task of tasks)
      events.push({
        key: 't' + task.id,
        start: Date.parse(task.due),
        label: 'Deadline',
        title: task.title,
        info: taskLabel(task).course + ' · ' + task.kind + taskQualifier(task, data.tasks),
        task,
        done: marked.includes(task.id),
      })
    if (showClasses)
      for (const date of calendar)
        for (const meeting of meetingsForDay(visible, date)) {
          events.push({
            key: 'c' + meeting.key,
            start: meeting.start,
            finish: meeting.finish,
            label: 'Class',
            title: meeting.title,
            info:
              meeting.room + ' · Ends ' + timeText(new Date(meeting.finish), new Date(meeting.start)),
          })
        }
  }
  const buckets = new Map<string, EventRow[]>()
  for (const event of events) {
    const key = localDay(new Date(event.start))
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(event)
  }
  const rows = (showAll ? events : (buckets.get(selected) ?? [])).sort((a, b) => a.start - b.start)
  const heading =
    mode === 'month'
      ? day.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      : mode === 'day'
        ? day.toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        : dayText(weekStart) +
          (weekStart.getFullYear() !== end.getFullYear() ? ', ' + weekStart.getFullYear() : '') +
          ' – ' +
          dayText(end) +
          ', ' +
          end.getFullYear()
  const markers = (entries: EventRow[]) => (
    <span aria-hidden>
      {entries.some((e) => e.plan) && <i />}
      {entries.some((e) => e.task) && <i className="deadline" />}
      {entries.some((e) => !e.plan && !e.task) && <i className="class" />}
    </span>
  )
  const [filters, setFilters] = useState(checklistDefaults)
  const [filtersOpen, expandFilters] = useState(false)
  const update = (change: Partial<typeof filters>) => setFilters((prev) => ({ ...prev, ...change }))
  const toggleFilter = (key: 'types' | 'levels', value: string) => {
    const list = filters[key]
    update({ [key]: list.includes(value) ? list.filter((x) => x !== value) : [...list, value] })
  }
  function changeList(done: boolean) {
    setTasksDone(done)
    if (done)
      update({
        levels: [],
        order: filters.order === 'risk' ? 'soon' : filters.order,
        when: filters.when === 'late' ? 'all' : filters.when,
      })
  }
  const riskMap = new Map(risks.filter((r) => r.studentId === sid).map((r) => [r.taskId, r]))
  const base = tasks.filter((t) => marked.includes(t.id) === tasksDone)
  const sections = new Map(visible.map((c) => [c.id, c]))
  const todo = taskResults(base, filters, now, sections, riskMap, tasksDone)
  const refined = filters.types.length + filters.levels.length + Number(filters.when !== 'all')
  const changed = refined || filters.query || filters.order !== 'soon'
  const reset = () => setFilters(checklistDefaults)
  return (
    <div className="study-page">
      <div className="pageHead">
        <div>
          <h1>Study planner</h1>
          <p>Plan your time around classes and deadlines.</p>
        </div>
        <div className="study-toolbar">
          {courses.length > 0 && <CourseFilter />}
          <button className="btn" onClick={() => navigate('/alerts?new=1')}>
            <BellPlus size={16} />
            Add alert
          </button>
          <button className="btn primary" disabled={!courses.length} onClick={() => add()}>
            <Plus size={17} />
            Add study plan
          </button>
        </div>
      </div>
      {invalidLink && (
        <p role="alert" className="study-link-warning">
          This link doesn’t identify an available task. No plan was created.
          {courses.length > 0 && ' Choose Add study plan to select a current task.'}
        </p>
      )}
      {!courses.length ? (
        <Empty
          title="No active courses"
          detail="Study plans and tasks will appear here when you have an active course."
        />
      ) : (
        <div className="study-layout">
          <div className="panel study-schedule">
            <div className="study-header">
              <div className="study-switch">
                {(['day', 'week', 'month', 'all'] as const).map((item, i) => (
                  <button key={item} aria-pressed={mode === item} onClick={() => display(item)}>
                    {['Day', 'Week', 'Month', 'All plans'][i]}
                  </button>
                ))}
              </div>
              {!showAll && (
                <label className="study-option">
                  <input
                    type="checkbox"
                    checked={showClasses}
                    onChange={(e) => setShowClasses(e.target.checked)}
                  />
                  Class schedule
                </label>
              )}
            </div>
            {!showAll && (
              <div className="study-week">
                <div className="study-header">
                  <h2>{heading}</h2>
                  <div className="study-tools planner-paging">
                    <input
                      aria-label="Go to date"
                      type="date"
                      value={selected}
                      onChange={(e) => {
                        const target = plannerDate('?date=' + e.target.value)
                        if (target) display(mode, target)
                      }}
                    />
                    <Tool
                      label={'Previous ' + mode}
                      onClick={() => display(mode, moveCalendar(mode, day, -1))}
                    >
                      <ChevronLeft />
                    </Tool>
                    <button className="study-text" onClick={() => display(mode, new Date())}>
                      Today
                    </button>
                    <Tool
                      label={'Next ' + mode}
                      onClick={() => display(mode, moveCalendar(mode, day, 1))}
                    >
                      <ChevronRight />
                    </Tool>
                  </div>
                </div>
                {mode !== 'day' && (
                  <>
                    {mode === 'month' && (
                      <div aria-hidden className="planner-weekdays">
                        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => (
                          <span key={label}>{label}</span>
                        ))}
                      </div>
                    )}
                    <div className={mode === 'month' ? 'study-days planner-month' : 'study-days'}>
                      {calendar.map((d) => {
                        const key = localDay(d),
                          entries = buckets.get(key) ?? []
                        return (
                          <button
                            key={key}
                            aria-pressed={key === selected}
                            data-adjacent={d.getMonth() !== day.getMonth()}
                            aria-current={key === today ? 'date' : undefined}
                            aria-label={dayText(d) + ', ' + entries.length + ' events'}
                            onClick={() => display(mode, d)}
                          >
                            {mode !== 'month' &&
                              d.toLocaleDateString('en-US', { weekday: 'short' })}
                            <strong>{d.getDate()}</strong>
                            {markers(entries)}
                          </button>
                        )
                      })}
                    </div>
                    <div className="planner-key">
                      <span>
                        <i />
                        Study plan
                      </span>
                      <span>
                        <i className="deadline" />
                        Deadline
                      </span>
                      {showClasses && (
                        <span>
                          <i className="class" />
                          Class
                        </span>
                      )}
                    </div>
                  </>
                )}
                <div className="study-progress">
                  <div>
                    <span>
                      Weekly study time
                      {mode !== 'week' ? ' · ' + dayText(weekStart) + ' – ' + dayText(end) : ''}
                    </span>
                    <strong>
                      {duration(studied)} of {duration(total)} completed
                    </strong>
                    <button
                      className="acLink"
                      onClick={() => navigate('/workload?date=' + localDay(weekStart))}
                    >
                      View workload
                    </button>
                  </div>
                  <progress
                    aria-label="Completed minutes this week"
                    value={studied}
                    max={total || 1}
                  />
                </div>
              </div>
            )}
            <div className="study-agenda" data-view={mode}>
              <div className="study-header">
                <h2>
                  {showAll
                    ? 'All study plans'
                    : (selected === today
                        ? 'Today'
                        : day.toLocaleDateString('en-US', { weekday: 'long' })) +
                      ', ' +
                      dayText(day)}
                </h2>
                <span>
                  {showAll && plans.filter((p) => !p.done).length + ' unfinished · '}
                  {rows.length} {rows.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              {rows.length ? (
                rows.map((row) => {
                  const plan = row.plan,
                    task = row.task
                  const start = new Date(row.start)
                  const finish = row.finish === undefined ? undefined : new Date(row.finish)
                  const linked = plan?.taskId ? assigned.get(plan.taskId) : task
                  const qualifier = linked ? taskLabel(linked).qualifier : ''
                  const context = plan && details(plan, false, !qualifier)
                  const actionName =
                    row.title +
                    (linked && context ? linkedTitle(row.title, linked, qualifier) : '') +
                    qualifier +
                    (context ? ' · ' + context : '')
                  return (
                    <div key={row.key} className={'study-row' + (row.done ? ' study-done' : '')}>
                      <div className="study-time">
                        {showAll && (
                          <strong>
                            {start.toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </strong>
                        )}
                        {timeText(start, finish)}
                        {mode === 'day' && plan && finish && (
                          <small>until {timeText(finish, start)}</small>
                        )}
                      </div>
                      <div className={'study-stamp ' + (task ? 'due' : plan ? 'plan' : 'class')}>
                        {task ? <Clock3 /> : plan ? <BookOpen /> : <GraduationCap />}
                      </div>
                      <div className="study-copy">
                        <span>
                          {row.label}
                          {row.done ? ' · Completed' : ''}
                        </span>
                        <strong>{row.title}</strong>
                        <small>
                          {row.info}
                          {context?.includes(' · Ref ') &&
                            context.slice(context.lastIndexOf(' · Ref '))}
                        </small>
                        {plan &&
                          linked &&
                          !plan.done &&
                          !graded.has(linked.id) &&
                          !marked.includes(linked.id) &&
                          deadlineWarning(row.start, plan.minutes, Date.parse(linked.due)) && (
                            <small className="study-warn">
                              Runs past the deadline · {dateLabel(linked.due)}
                            </small>
                          )}
                      </div>
                      <div className="study-tools">
                        {(task || plan) && (
                          <input
                            type="checkbox"
                            checked={row.done}
                            disabled={busy}
                            aria-label={
                              (row.done ? 'Reopen ' : 'Complete ') +
                              actionName +
                              (plan ? ' · Study session' : ' · Task')
                            }
                            onChange={() => (plan ? completePlan(plan) : completeTask(task!))}
                          />
                        )}
                        {plan && (
                          <>
                            <Tool
                              label={'Edit ' + actionName}
                              onClick={() => setEditor({ type: 'plan', item: plan })}
                            >
                              <Pencil />
                            </Tool>
                            <Tool
                              label={'Delete ' + actionName}
                              danger
                              onClick={() => setEditor({ type: 'plan', item: plan, remove: true })}
                            >
                              <Trash2 />
                            </Tool>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })
              ) : (
                <Empty
                  title={showAll ? 'No study plans yet' : 'Your day is clear'}
                  detail="Add a study plan to reserve time."
                />
              )}
            </div>
          </div>
          <aside className="panel study-deadlines">
            <h2>Task checklist</h2>
            <p>
              {overdue ? overdue + ' overdue · ' : ''}
              {tasks.filter((t) => !marked.includes(t.id)).length} open tasks across all dates
            </p>
            <div className="study-switch">
              <button aria-pressed={!tasksDone} onClick={() => changeList(false)}>
                Open
              </button>
              <button aria-pressed={tasksDone} onClick={() => changeList(true)}>
                Completed
              </button>
            </div>
            <div className="task-controls">
              <div className="task-search">
                <input
                  type="search"
                  value={filters.query}
                  onChange={(e) => update({ query: e.target.value })}
                  placeholder="Find a task or course"
                  aria-label="Search checklist"
                />
                <button
                  className="btn"
                  aria-expanded={filtersOpen}
                  onClick={() => expandFilters(!filtersOpen)}
                >
                  <SlidersHorizontal size={15} /> Filters{refined ? ' (' + refined + ')' : ''}
                </button>
              </div>
              {filtersOpen && (
                <div className="task-refine">
                  <label>
                    Deadline
                    <select
                      value={filters.when}
                      onChange={(e) => update({ when: e.target.value as typeof filters.when })}
                    >
                      {Object.entries(dueWindows)
                        .filter(([key]) => !tasksDone || key !== 'late')
                        .map(([key, text]) => (
                          <option key={key} value={key}>
                            {text}
                          </option>
                        ))}
                    </select>
                  </label>
                  <fieldset>
                    <legend>Assessment type</legend>
                    <div>
                      {kinds.map((k) => (
                        <button
                          key={k}
                          aria-pressed={filters.types.includes(k)}
                          onClick={() => toggleFilter('types', k)}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {!tasksDone && (
                    <fieldset>
                      <legend>Risk level</legend>
                      <div>
                        {['High', 'Moderate', 'Low'].map((k) => (
                          <button
                            key={k}
                            aria-pressed={filters.levels.includes(k)}
                            onClick={() => toggleFilter('levels', k)}
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>
              )}
              <div className="task-sort">
                <span role="status">
                  {todo.length} of {base.length} shown
                </span>
                <select
                  aria-label="Sort checklist"
                  value={filters.order}
                  onChange={(e) => update({ order: e.target.value as typeof filters.order })}
                >
                  {Object.entries(taskOrders)
                    .filter(([key]) => !tasksDone || key !== 'risk')
                    .map(([key, text]) => (
                      <option key={key} value={key}>
                        {text}
                      </option>
                    ))}
                </select>
              </div>
              {!!changed && (
                <button className="study-text" onClick={reset}>
                  Reset checklist
                </button>
              )}
            </div>
            {todo.map((t) => (
              <div className="study-row" key={t.id}>
                <input
                  type="checkbox"
                  checked={tasksDone}
                  aria-label={
                    (tasksDone ? 'Reopen ' : 'Mark complete ') +
                    t.title +
                    taskLabel(t).qualifier +
                    ' · Task checklist'
                  }
                  disabled={busy}
                  onChange={() => completeTask(t)}
                />
                <div className="study-copy">
                  <span>
                    {taskLabel(t).course} · {t.kind}
                    {!tasksDone && riskMap.has(t.id) && (
                      <span className="task-risk" data-level={riskMap.get(t.id)!.level}>
                        {riskMap.get(t.id)!.level} risk
                      </span>
                    )}
                  </span>
                  <strong>{t.title}</strong>
                  <small className={!tasksDone && Date.parse(t.due) <= now ? 'study-warn' : ''}>
                    {!tasksDone && Date.parse(t.due) <= now ? 'Overdue · ' : ''}
                    {taskLabel(t).due}
                  </small>
                </div>
                {!tasksDone && (
                  <Tool
                    label={'Plan time for ' + t.title + taskLabel(t).qualifier}
                    onClick={() => add(t)}
                  >
                    <CalendarPlus />
                  </Tool>
                )}
              </div>
            ))}
            {!todo.length && (
              <Empty
                title={
                  base.length
                    ? 'No matching tasks'
                    : tasksDone
                      ? 'No completed tasks'
                      : 'All caught up'
                }
                detail={
                  base.length
                    ? 'Reset the checklist or try a different search.'
                    : tasksDone
                      ? 'Completed tasks will appear here.'
                      : 'There are no open tasks.'
                }
              />
            )}
          </aside>
        </div>
      )}
      {editor && (
        <EditItem
          editor={editor}
          student={student}
          close={(date) => {
            if (date) {
              display('week', date)
            }
            dismiss()
          }}
        />
      )}
    </div>
  )
}

export function Alerts() {
  const { student } = useWorkspace()
  return student ? (
    <AlertPage key={student.id} student={student} />
  ) : (
    <Empty title="No student selected" detail="Choose a student to see their alerts." />
  )
}
function AlertPage({ student }: { student: Student }) {
  const { data, risks, busy, save, navigate, scope, catalog, profile } = useWorkspace()
  const sid = student.id
  const [filter, select] = useState<AlertFilter>(() =>
    typeof history === 'undefined' ? 'All' : restoredFilter(history.state?.alertStatus, profile, sid))
  function setFilter(next: AlertFilter) {
    select(next)
    try {
      history.replaceState({ ...history.state, alertStatus: alertVisit(profile, sid, next) }, '', location.href)
    } catch {
      // Even a full or unavailable history store should allow local filtering.
    }
  }
  const { editor, setEditor, dismiss, invalidLink } = useEditor('reminder', student)
  const now = useClock()
  const zone = deviceZone()
  const labels = useMemo(() => alertLabels(data, student, catalog), [data, student, catalog, zone])
  const taskLabel = labels.describe
  const reminderRefs = labels.references
  const sources = useMemo(() => new Map(
    data.plans.filter(p => p.studentId === sid).map(p => [linkedId(p.id), p])
  ), [data.plans, sid])
  const items = alertsFor(data, sid, risks, now).filter(
    (a) => !a.courseId || includesCourse(scope, a.courseId),
  )
  const unread = items.filter((a) => !a.later && !a.read)
  const visible = items.filter(
    (a) => filter === 'All' || (a.later ? 'Scheduled' : a.read ? 'Read' : 'Unread') === filter,
  )
  return (
    <div className="study-page">
      <div className="pageHead">
        <div>
          <h1>Alerts</h1>
          <p>Personal reminders, upcoming deadlines and course risks.</p>
        </div>
        <div className="study-toolbar">
          <CourseFilter />
          <button className="btn primary" onClick={() => setEditor({ type: 'reminder' })}>
            <Plus size={17} />
            Add alert
          </button>
        </div>
      </div>
      {invalidLink && (
        <p role="alert" className="study-link-warning">
          This link doesn’t identify an available task. No alert was created. Choose Add alert to
          select a current task or create a personal reminder.
        </p>
      )}
      <section className="panel study-inbox">
        <div className="study-header">
          <div className="study-switch">
            {alertFilters.map((f) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f}
                {f === 'Unread' ? ' (' + unread.length + ')' : ''}
              </button>
            ))}
          </div>
          <button
            className="study-text"
            aria-describedby="alert-read-scope"
            disabled={busy || !unread.length}
            onClick={() =>
              void save((d) => {
                unread.forEach((item) => setRead(d, sid, item, true))
              }, 'Alerts marked as read')
            }
          >
            <CheckCheck size={17} /> Mark all read
          </button>
          <span id="alert-read-scope" className="alert-read-scope">
            {markScope(unread.length, scope.ids.length > 0, filter === 'Scheduled' || filter === 'Read')}
          </span>
        </div>
        {visible.map((item) => {
          const r = item.reminder
          const source = r && sources.get(r.id)
          const linked = source && r && isPlanReminder(source, r) ? source : undefined
          const task = item.task
          const course = task
            ? taskLabel(task).course
            : labels.courses.get(item.courseId ?? '')
          const qualifier = task ? taskLabel(task).qualifier : ''
          const actionName = item.title + qualifier
          const alarmTime = r ? sessionWhen(r.at) + (reminderRefs.get(r.id) ?? '') : ''
          const actionTime = r
            ? ' · ' +
              (qualifier ? '' : (course ?? 'Personal') + ' · ') +
              alarmTime +
              (task ? linkedTitle(item.title, task, qualifier) : '') +
              (linked && linked.title !== item.title ? ' · Study plan ' + linked.title : '')
            : ''
          const kind =
            item.type === 'risk'
              ? 'High risk · Demo estimate' + (Date.parse(item.at) <= now ? ' · Overdue' : '')
              : item.type === 'due'
                ? Date.parse(item.at) <= now
                  ? 'Overdue'
                  : 'Due soon'
                : (item.later ? 'Scheduled · ' : '') +
                  (linked ? 'Study plan reminder' : task ? 'Task reminder' : course ? 'Course reminder' : 'Personal alert')
          return (
            <div
              key={item.id}
              className={'study-row' + (!item.read && !item.later ? ' is-new' : '')}
            >
              <div className={'study-stamp ' + item.type}>
                {item.type === 'risk' ? (
                  <CircleAlert />
                ) : item.type === 'due' ? (
                  <AlarmClock />
                ) : (
                  <Bell />
                )}
              </div>
              <div className="study-copy">
                <span>
                  {kind}
                  {course ? ' · ' + course : ''}
                </span>
                <strong>{item.title}</strong>
                <small>
                  {r ? '' : 'Due '}
                  {r ? alarmTime : task && taskLabel(task).due}
                  {linked && linked.title !== item.title ? ' · Plan · ' + linked.title : ''}
                  {r && task && (
                    <>
                      {r.title !== task.title ? ' · ' + task.title : ''}
                      {taskLabel(task).detail && ' · Due ' + taskLabel(task).detail}
                    </>
                  )}
                </small>
              </div>
              <div className="study-tools">
                {item.type === 'risk' && item.task && (
                  <button
                    className="study-text"
                    aria-label={'View risk for ' + actionName}
                    onClick={() => navigate('/risk?task=' + encodeURIComponent(item.task!.id))}
                  >
                    View risk
                  </button>
                )}
                {item.task && !r && (
                  <button
                    className="study-text"
                    aria-label={'Make a plan for ' + actionName}
                    onClick={() =>
                      navigate('/planner?new=1&task=' + encodeURIComponent(item.task!.id))
                    }
                  >
                    <CalendarDays size={16} /> Make a plan
                  </button>
                )}
                {!item.later && (
                  <Tool
                    label={'Mark ' + actionName + (item.read ? ' unread' : ' read') + actionTime}
                    onClick={() =>
                      void save(
                        (d) => setRead(d, sid, item, !item.read),
                        item.read ? 'Marked as unread' : 'Marked as read',
                      )
                    }
                  >
                    {item.read ? <Mail /> : <MailOpen />}
                  </Tool>
                )}
                {r && (
                  <>
                    <Tool
                      label={'Edit ' + actionName + actionTime}
                      onClick={() => setEditor({ type: 'reminder', item: r })}
                    >
                      <Pencil />
                    </Tool>
                    <Tool
                      label={'Delete ' + actionName + actionTime}
                      danger
                      onClick={() => setEditor({ type: 'reminder', item: r, remove: true })}
                    >
                      <Trash2 />
                    </Tool>
                  </>
                )}
              </div>
            </div>
          )
        })}
        {!visible.length && (
          <Empty
            title={filter === 'Unread' ? 'All caught up' : 'No alerts here'}
            detail="Add a personal reminder or choose another view."
          />
        )}
      </section>
      {editor && (
        <EditItem
          student={student}
          editor={editor}
          close={(date) => {
            if (date) setFilter('All')
            dismiss()
          }}
        />
      )}
    </div>
  )
}
