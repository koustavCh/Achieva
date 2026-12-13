import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlarmClock,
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
import { sampleEvents } from '../sample-data'
import { CourseFilter } from './CourseFilter'
import { includesCourse } from './course-scope'
import { Modal, useWorkspace } from './workspace'
import { signalTaskLabels } from './signal-task-labels'
import { taskQualifier } from './task-details'
import {
  dateLabel,
  id,
  isAssigned,
  localInput,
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
  linkedId,
  linkedReminder,
  removePlans,
  savePlan,
  saveReminder,
  setPlanDone,
  type AlertItem,
} from './plan-actions'
export { unreadAlerts } from './plan-actions'
import './planner.css'

const localDay = (date: Date) => localInput(date).slice(0, 10)
const dayText = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const timeText = (date: Date) =>
  date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const shift = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12)
const duration = (minutes: number) =>
  minutes < 60
    ? minutes + ' min'
    : Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')

// Match Risk signals even when a completed task no longer appears in the checklist.
function useTaskLabels({ tasks, courses }: Data) {
  return useMemo(() => signalTaskLabels(tasks, courses), [tasks, courses])
}

function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 15000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return now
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
function EditItem({ student, editor, close }: EditorProps) {
  const { save, data, scope, setCourseId, busy } = useWorkspace()
  const taskLabel = useTaskLabels(data)
  const planMode = editor.type === 'plan'
  const plan = editor.item && 'start' in editor.item ? editor.item : undefined
  const reminder = editor.item && 'at' in editor.item ? editor.item : undefined
  const related = plan && linkedReminder(data, plan)
  const sourcePlan =
    reminder &&
    data.plans.find(
      (p) =>
        p.studentId === student.id &&
        p.courseId === reminder.courseId &&
        linkedId(p.id) === reminder.id,
    )
  const courses = data.courses.filter((c) => student.courseIds.includes(c.id))
  const [course, setCourse] = useState(() => {
    if (editor.item) return editor.item.courseId ?? ''
    if (editor.task) return editor.task.courseId
    const selected = scope.ids.find((id) => courses.some((c) => c.id === id))
    return selected ?? (planMode ? (courses[0]?.id ?? '') : '')
  })
  const [taskId, setTask] = useState(editor.item?.taskId ?? editor.task?.id ?? '')
  const taskOptions = data.tasks
    .filter((t) => t.courseId === course && isAssigned(student, t))
    .sort((a, b) => Date.parse(b.due) - Date.parse(a.due))
  const task = taskOptions.find((t) => t.id === taskId)
  const [title, setTitle] = useState(
    editor.item?.title ?? (editor.task ? ('Study for ' + editor.task.title).slice(0, 100) : ''),
  )
  const [when, setWhen] = useState(() => {
    if (editor.item) return localInput(new Date(plan?.start ?? reminder!.at))
    const next = new Date(Math.ceil((Date.now() + 30 * 60000) / (15 * 60000)) * 15 * 60000)
    if (editor.date && localDay(editor.date) !== localDay(new Date())) {
      const selected = shift(editor.date, 0)
      selected.setHours(10, 0)
      return localInput(selected)
    }
    return localInput(next)
  })
  const [minutes, setMinutes] = useState(String(plan?.minutes ?? 45))
  const [lead, setLead] = useState(related && plan ? 'keep' : 'none')
  const [error, setError] = useState('')
  const noun = planMode ? 'study plan' : 'alert'
  const sid = student.id
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setError('')
    if (editor.remove && editor.item) {
      const key = editor.item.id
      const ok = await save(
        (d) => {
          if (planMode) removePlans(d, sid, (p) => p.id === key)
          else d.reminders = d.reminders.filter((r) => r.studentId !== sid || r.id !== key)
        },
        planMode ? 'Study plan deleted' : 'Alert deleted',
      )
      if (ok) close()
      return
    }
    const at = new Date(when)
    if (!title.trim()) return setError('Enter a title.')
    if (!Number.isFinite(+at) || localInput(at) !== when)
      return setError('Choose a valid local date and time.')
    if (planMode && (!course || !Number.isInteger(+minutes) || +minutes < 1 || +minutes > 720))
      return setError('Choose a course and enter 1 to 720 minutes.')
    const start = at.toISOString()
    const key = editor.item?.id ?? id()
    const name = title.trim()
    const ok = await save(
      (d) => {
        if (planMode) {
          const updated: Plan = {
            id: key,
            studentId: sid,
            courseId: course,
            taskId: task?.id,
            title: name,
            start,
            minutes: +minutes,
            done: d.plans.find((p) => p.id === key && p.studentId === sid)?.done ?? false,
          }
          if (lead === 'none') {
            savePlan(d, updated)
          } else {
            const delta =
              lead === 'keep' && related && plan
                ? Date.parse(plan.start) - Date.parse(related.at)
                : Number(lead) * 60000
            const time = new Date(+at - delta).toISOString()
            savePlan(d, updated, {
              at: time,
              title:
                lead === 'keep' && related && related.title !== plan?.title ? related.title : name,
              read: related?.at === time ? related.read : false,
            })
          }
        } else {
          saveReminder(d, {
            id: key,
            studentId: sid,
            title: name,
            courseId: course || undefined,
            taskId: task?.id,
            at: start,
            read: reminder?.at === start ? reminder.read : false,
          })
        }
      },
      planMode ? 'Study plan saved' : 'Alert saved',
    )
    if (ok) {
      if (course && !includesCourse(scope, course)) setCourseId('all')
      close(at)
    }
  }
  return (
    <Modal
      title={(editor.remove ? 'Delete ' : editor.item ? 'Edit ' : 'Add ') + noun}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form className="study-editor" onSubmit={submit}>
        {editor.remove ? (
          <p>
            Delete <strong>{editor.item?.title}</strong>
            {related ? ' and its linked alert' : ''}?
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
        ) : (
          <>
            <label className="field">
              Title
              <input
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={planMode ? 'Review problem set' : 'Bring calculator to class'}
              />
            </label>
            <label className="field">
              Course{!planMode ? ' (optional)' : ''}
              <select
                required={planMode}
                value={course}
                onChange={(e) => {
                  setCourse(e.target.value)
                  setTask('')
                }}
              >
                {!planMode && <option value="">Personal</option>}
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </label>
            {sourcePlan && course !== sourcePlan.courseId && (
              <p role="status">
                This alert will be independent of <strong>{sourcePlan.title}</strong>. Changing or
                deleting that study plan will no longer affect this alert.
              </p>
            )}
            {course && (
              <label className="field">
                Task (optional)
                <select value={taskId} onChange={(e) => setTask(e.target.value)}>
                  <option value="">No linked task</option>
                  {taskOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} · {taskQualifier(t, data.tasks, '') || dayText(new Date(t.due))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className={planMode ? 'study-when' : ''}>
              <label className="field">
                {planMode ? 'Starts' : 'Alert time'}
                <input
                  type="datetime-local"
                  value={when}
                  required
                  onChange={(e) => setWhen(e.target.value)}
                />
              </label>
              {planMode && (
                <label className="field">
                  Minutes
                  <input
                    type="number"
                    min={1}
                    max={720}
                    step={1}
                    required
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                  />
                </label>
              )}
            </div>
            {task && (
              <p className={Date.parse(when) > Date.parse(task.due) ? 'study-warn' : ''}>
                {Date.parse(when) > Date.parse(task.due) ? 'This is after the deadline. ' : ''}Due{' '}
                {taskLabel(task).due}.
              </p>
            )}
            {planMode && (
              <label className="field">
                In-app alert
                <select value={lead} onChange={(e) => setLead(e.target.value)}>
                  {related && <option value="keep">Keep existing reminder interval</option>}
                  <option value="none">No alert</option>
                  <option value="0">At start time</option>
                  <option value="15">15 minutes before</option>
                  <option value="30">30 minutes before</option>
                  <option value="60">1 hour before</option>
                </select>
              </label>
            )}
            <p>
              Times use {Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')}.{' '}
              {planMode
                ? plan?.done && lead !== 'none'
                  ? 'This alert stays paused until you reopen the completed plan.'
                  : ''
                : 'Your reminder appears in Alerts and becomes unread at the selected time.'}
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
    window.history.replaceState(window.history.state, '', window.location.pathname)
    const task = editorTask(data, student, params.getAll('task'))
    if (task === null) {
      changeEditor(null)
      setInvalidLink(true)
      return
    }
    if (type === 'reminder' || data.courses.some((c) => student.courseIds.includes(c.id)))
      setEditor({ type, task })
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
  const { data, scope, save, busy, navigate } = useWorkspace()
  const now = useClock()
  const { editor, setEditor, dismiss, invalidLink } = useEditor('plan', student)
  const assigned = assignedTasks(data, student)
  const taskLabel = useTaskLabels(data)
  const studentPlans = data.plans.filter(
    (p) => p.studentId === student.id && (!p.taskId || assigned.has(p.taskId)),
  )
  const [day, setDay] = useState(() => {
    const today = new Date()
    const next = studentPlans
      .filter((p) => !p.done && includesCourse(scope, p.courseId) && Date.parse(p.start) >= +today)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
    // Highlight a real session when one is already scheduled this week.
    const sunday = shift(today, 6 - ((today.getDay() + 6) % 7))
    return next && localDay(new Date(next.start)) <= localDay(sunday) ? new Date(next.start) : today
  })
  const [showAll, setShowAll] = useState(
    () => new URLSearchParams(window.location.search).get('view') === 'all',
  )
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
  const weekStart = shift(day, -((day.getDay() + 6) % 7))
  const days = Array.from({ length: 7 }, (_, i) => shift(weekStart, i))
  const selected = localDay(day)
  const today = localDay(new Date(now))
  const end = days[6]
  const sessions = plans.filter(
    (p) =>
      localDay(new Date(p.start)) >= localDay(weekStart) &&
      localDay(new Date(p.start)) <= localDay(end),
  )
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
  function add(task?: Task, date?: Date) {
    setEditor({ type: 'plan', task, date })
  }
  const events: EventRow[] = plans.map((plan) => {
    const linked = plan.taskId ? assigned.get(plan.taskId) : undefined
    return {
      key: 'p' + plan.id,
      start: Date.parse(plan.start),
      label: 'Study plan',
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
      for (const entry of sampleEvents) {
        const course = visible.find((c) => c.id === entry.courseId)
        if (!course || entry.kind === 'Student advising') continue
        const start = Date.parse(localDay(days[entry.day]) + 'T' + entry.start)
        const finish = Date.parse(localDay(days[entry.day]) + 'T' + entry.end)
        events.push({
          key: 'c' + entry.id,
          start,
          label: 'Class',
          title: course.code + ' · ' + entry.kind,
          info: (course.room?.trim() || entry.room) + ' · Ends ' + timeText(new Date(finish)),
        })
      }
  }
  const rows = events
    .filter((e) => showAll || localDay(new Date(e.start)) === selected)
    .sort((a, b) => a.start - b.start)
  const todo = tasks.filter((t) => marked.includes(t.id) === tasksDone)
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
          <button
            className="btn primary"
            disabled={!courses.length}
            onClick={() => add(undefined, !showAll && selected >= today ? day : undefined)}
          >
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
          title="No courses yet"
          detail="You can make study plans after enrolling in a course."
        />
      ) : (
        <div className="study-layout">
          <div className="panel study-schedule">
            <div className="study-header">
              <div className="study-switch">
                <button aria-pressed={!showAll} onClick={() => setShowAll(false)}>
                  Week
                </button>
                <button aria-pressed={showAll} onClick={() => setShowAll(true)}>
                  All plans
                </button>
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
                  <h2>
                    {dayText(weekStart)} – {dayText(end)}, {end.getFullYear()}
                  </h2>
                  <div className="study-tools">
                    <Tool label="Previous week" onClick={() => setDay(shift(day, -7))}>
                      <ChevronLeft />
                    </Tool>
                    <button className="study-text" onClick={() => setDay(new Date())}>
                      Today
                    </button>
                    <Tool label="Next week" onClick={() => setDay(shift(day, 7))}>
                      <ChevronRight />
                    </Tool>
                  </div>
                </div>
                <div className="study-days">
                  {days.map((d) => {
                    const key = localDay(d),
                      entries = events.filter((e) => localDay(new Date(e.start)) === key)
                    return (
                      <button
                        key={key}
                        aria-pressed={key === selected}
                        aria-current={key === today ? 'date' : undefined}
                        aria-label={dayText(d) + ', ' + entries.length + ' events'}
                        onClick={() => setDay(d)}
                      >
                        {d.toLocaleDateString('en-US', { weekday: 'short' })}
                        <strong>{d.getDate()}</strong>
                        <span>
                          {entries.some((e) => e.plan) && <i />}
                          {entries.some((e) => e.task) && <i className="deadline" />}
                          {entries.some((e) => !e.plan && !e.task) && <i className="class" />}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="study-progress">
                  <div>
                    <span>Weekly study time</span>
                    <strong>
                      {duration(studied)} of {duration(total)} completed
                    </strong>
                  </div>
                  <progress value={studied} max={total || 1} />
                </div>
              </div>
            )}
            <div className="study-agenda">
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
                  const linked = plan?.taskId ? assigned.get(plan.taskId) : task
                  const actionName = row.title + (linked ? taskLabel(linked).qualifier : '')
                  return (
                    <div key={row.key} className={'study-row' + (row.done ? ' study-done' : '')}>
                      <div className="study-time">
                        {showAll && <strong>{dayText(new Date(row.start))}</strong>}
                        {timeText(new Date(row.start))}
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
                        <small>{row.info}</small>
                      </div>
                      <div className="study-tools">
                        {(task || plan) && (
                          <input
                            type="checkbox"
                            checked={row.done}
                            disabled={busy}
                            aria-label={(row.done ? 'Reopen ' : 'Complete ') + actionName}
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
              <button aria-pressed={!tasksDone} onClick={() => setTasksDone(false)}>
                Open
              </button>
              <button aria-pressed={tasksDone} onClick={() => setTasksDone(true)}>
                Completed
              </button>
            </div>
            {todo.map((t) => (
              <div className="study-row" key={t.id}>
                <input
                  type="checkbox"
                  checked={tasksDone}
                  aria-label={
                    (tasksDone ? 'Reopen ' : 'Mark complete ') + t.title + taskLabel(t).qualifier
                  }
                  disabled={busy}
                  onChange={() => completeTask(t)}
                />
                <div className="study-copy">
                  <span>
                    {taskLabel(t).course} · {t.kind}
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
                title={tasksDone ? 'No completed tasks' : 'All caught up'}
                detail={
                  tasksDone ? 'Completed tasks will appear here.' : 'There are no open tasks.'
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
              setDay(date)
              setShowAll(false)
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
  const { data, risks, busy, save, navigate, scope } = useWorkspace()
  const sid = student.id
  const [filter, setFilter] = useState('All')
  const { editor, setEditor, dismiss, invalidLink } = useEditor('reminder', student)
  const now = useClock()
  const taskLabel = useTaskLabels(data)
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
            {['All', 'Unread', 'Scheduled', 'Read'].map((f) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f}
                {f === 'Unread' ? ' (' + unread.length + ')' : ''}
              </button>
            ))}
          </div>
          <button
            className="study-text"
            disabled={busy || !unread.length}
            onClick={() =>
              void save((d) => {
                unread.forEach((item) => setRead(d, sid, item, true))
              }, 'Alerts marked as read')
            }
          >
            <CheckCheck size={17} /> Mark all read
          </button>
        </div>
        {visible.map((item) => {
          const r = item.reminder
          const task = item.task
          const course = task
            ? taskLabel(task).course
            : data.courses.find((c) => c.id === item.courseId)?.code
          const actionName = item.title + (task ? taskLabel(task).qualifier : '')
          const kind =
            item.type === 'risk'
              ? 'High risk · Demo estimate'
              : item.type === 'due'
                ? Date.parse(item.at) < now
                  ? 'Overdue'
                  : 'Due soon'
                : item.later
                  ? 'Scheduled'
                  : 'Personal alert'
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
                  {task && !r ? taskLabel(task).due : dateLabel(item.at)}
                  {r && task && (
                    <>
                      {r.title !== task.title ? ' · ' + task.title : ''}
                      {taskQualifier(task, data.tasks, ' · Due ')}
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
                    label={'Mark ' + actionName + (item.read ? ' unread' : ' read')}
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
                      label={'Edit ' + actionName}
                      onClick={() => setEditor({ type: 'reminder', item: r })}
                    >
                      <Pencil />
                    </Tool>
                    <Tool
                      label={'Delete ' + actionName}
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
