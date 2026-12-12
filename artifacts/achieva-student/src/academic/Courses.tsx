import { useState } from 'react'
import { addDays, format, isSameDay, startOfWeek } from 'date-fns'
import {
  BookOpen,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  GraduationCap,
  MapPin,
  Pencil,
  Plus,
  Search,
  Star,
  Users,
} from 'lucide-react'
import { advisorEvents } from '../advisor-data'
import { useWorkspace, Modal } from './workspace'
import { CourseFilter } from './CourseFilter'
import { studentLabel } from './student-identity'
import { includesCourse, matchesStudent, unrestricted, type CourseScope } from './course-scope'
import {
  averageGrade,
  dateLabel,
  isAssigned,
  rawScore,
  type Course,
  type Data,
  type Plan,
  type Student,
} from './types'
import './courses.css'

const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')
const monday = (offset: number) => addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), offset * 7)
const fmt = (v: number) => Number(v.toFixed(1))
const hours = (plans: Plan[]) => plans.reduce((sum, p) => sum + p.minutes, 0) / 60
const timeLabel = (hours: number) => {
  const mins = Math.round(hours * 60)
  return mins < 60
    ? mins + 'm'
    : Math.floor(mins / 60) + 'h' + (mins % 60 ? ' ' + (mins % 60) + 'm' : '')
}
const count = (num: number, word: string) => num + ' ' + word + (num === 1 ? '' : 's')
const match = (term: string, ...fields: string[]) =>
  fields.join(' ').toLowerCase().includes(term.trim().toLowerCase())
const shortName = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((s, i) => (i ? s.slice(0, 1) + '.' : s))
    .join(' ')

function courseSummary(data: Data, course: Course, scope: CourseScope, learner?: Student) {
  const roster = learner
    ? [learner]
    : data.students.filter((s) => s.courseIds.includes(course.id) && matchesStudent(scope, s))
  const students = new Map(roster.map((s) => [s.id, s]))
  const tasks = data.tasks
    .filter((t) => t.courseId === course.id && (!learner || isAssigned(learner, t)))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due))
  const taskMap = new Map(tasks.map((t) => [t.id, t]))
  const grades = data.grades.flatMap((g) => {
    const student = students.get(g.studentId)
    const task = taskMap.get(g.taskId)
    return student && task && isAssigned(student, task) ? [{ ...g, pct: rawScore(g, task) }] : []
  })
  const done = new Set(
    learner ? [...(data.completed[learner.id] ?? []), ...grades.map((g) => g.taskId)] : [],
  )
  const active = tasks.filter((t) => !done.has(t.id))
  return { tasks, grades, roster, done, active, avg: averageGrade(grades.map((g) => g.pct)) }
}
function Find({
  text,
  value,
  onChange,
}: {
  text: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="acFind">
      <Search size={17} />
      <input
        aria-label={text}
        type="search"
        placeholder={text}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
function WeekPicker({
  offset,
  change,
  days = 7,
}: {
  offset: number
  change: (offset: number) => void
  days?: number
}) {
  const start = monday(offset)
  return (
    <div className="acWeekPicker">
      <button className="btn" aria-label="Previous week" onClick={() => change(offset - 1)}>
        <ChevronLeft size={16} />
      </button>
      <strong>
        {format(start, 'MMM d')} – {format(addDays(start, days - 1), 'MMM d, yyyy')}
      </strong>
      <button className="btn" aria-label="Next week" onClick={() => change(offset + 1)}>
        <ChevronRight size={16} />
      </button>
      {offset !== 0 && (
        <button className="acLink" onClick={() => change(0)}>
          This week
        </button>
      )}
    </div>
  )
}

export function Courses() {
  const { data, view, student, scope, navigate } = useWorkspace()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const learner = view === 'student'
  const selected =
    new URLSearchParams(location.search).get('course') ?? location.pathname.split('/courses/')[1]
  const courses = data.courses.filter((c) => !learner || student?.courseIds.includes(c.id))
  const found = courses.find((c) => c.id === selected)
  if (found) return <CoursePage course={found} learner={learner ? student : undefined} />
  const pinned = (c: Course) => learner && data.preferences[student?.id + ':favorite:' + c.id] === 'yes'
  const results = courses
    .filter((c) => includesCourse(scope, c.id) && match(query, c.name, c.code, c.instructor, c.room))
    .sort((a, b) => Number(pinned(b)) - Number(pinned(a)))
    .map((c) => ({ course: c, ...courseSummary(data, c, scope, learner ? student : undefined) }))
    .filter(
      (s) =>
        status === 'all' ||
        (status === 'favorites'
          ? pinned(s.course)
          : status === 'open'
            ? s.active.length > 0
            : s.active.length === 0),
    )
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Courses</h1>
          <p>
            {learner
              ? 'Track coursework, grades and deadlines.'
              : 'Review enrollment and assessment results by section.'}
          </p>
        </div>
        <div className="actions">
          <Find text="Search courses or instructors" value={query} onChange={setQuery} />
          <CourseFilter />
          {learner && (
            <select
              aria-label="Course status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">Any status</option>
              <option value="open">With open tasks</option>
              <option value="finished">Caught up</option>
              <option value="favorites">Favorites</option>
            </select>
          )}
        </div>
      </div>
      {results.length === 0 && (
        <div className="panel acEmpty">
          {courses.length ? 'No courses match your filters.' : 'No course enrollments yet.'}
        </div>
      )}
      <div className="acGrid">
        {results.map(({ course: c, avg, tasks, active, roster, grades }) => (
          <button
            key={c.id}
            className="panel acBox acCourse"
            onClick={() => navigate('/courses?course=' + encodeURIComponent(c.id))}
          >
            <span className="acSpread">
              <span className={'acCode acTone-' + c.color}>
                <BookOpen size={16} />
                {c.code}
              </span>
              <span className="acSmall">
                {pinned(c) && <Star size={15} fill="currentColor" />} Section {c.section}
              </span>
            </span>
            <strong className="acName">{c.name}</strong>
            <span className="acSmall">
              <GraduationCap size={16} />
              {c.instructor}
            </span>
            <span className="acSmall">
              <MapPin size={15} />
              {c.room}
            </span>
            <span className="acMetrics">
              <span>
                {learner ? 'Your average' : 'Class average'}
                <strong>{avg}</strong>
              </span>
              <span>
                {learner ? 'Open tasks' : 'Students'}
                <strong>{learner ? active.length : roster.length}</strong>
              </span>
              <span>
                {learner ? 'Completed' : 'Graded results'}
                <strong>
                  {learner ? tasks.length - active.length + ' / ' + tasks.length : grades.length}
                </strong>
              </span>
            </span>
            {learner && !!tasks.length && (
              <span className="acTrack">
                <i style={{ width: (100 * (tasks.length - active.length)) / tasks.length + '%' }} />
              </span>
            )}
            <span className="acLink">View course</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function CoursePage({ course, learner }: { course: Course; learner?: Student }) {
  const { data, navigate, save, busy, view, scope, setCourseId } = useWorkspace()
  // A direct link may point outside the remembered list selection.
  const detailScope = includesCourse(scope, course.id) ? scope : unrestricted
  const intersection =
    !learner && detailScope.match === 'all' && detailScope.ids.length > 1
      ? data.courses
          .filter((c) => includesCourse(detailScope, c.id))
          .map((c) => c.code)
          .join(', ')
      : ''
  const { tasks, grades, roster, done, active, avg } = courseSummary(data, course, detailScope, learner)
  const key = learner?.id + ':favorite:' + course.id,
    pinned = data.preferences[key] === 'yes'
  const toggleDone = (id: string) => {
    if (!learner) return
    void save(
      (draft) => {
        const current = draft.completed[learner.id] ?? []
        draft.completed[learner.id] = done.has(id) ? current.filter((x) => x !== id) : [...current, id]
      },
      done.has(id) ? 'Task reopened' : 'Task completed',
    )
  }
  const open = (path: string) => {
    if (detailScope.ids.length > 1) {
      if (path.startsWith('/gradebook') || path.startsWith('/risk')) {
        navigate(
          path + (path.includes('?') ? '&' : '?') + 'focusCourse=' + encodeURIComponent(course.id),
        )
      } else navigate(path)
      return
    }
    setCourseId(course.id)
    navigate(path)
  }
  const history = tasks
    .map((t) => ({ task: t, scores: grades.filter((g) => g.taskId === t.id).map((g) => g.pct) }))
    .filter((t) => t.scores.length)
    .slice(-6)
  const sections = learner
    ? [
        { title: 'Open tasks', items: active },
        { title: 'Completed & graded', items: tasks.filter((t) => done.has(t.id)).reverse() },
      ]
    : [{ title: 'Assessment results', items: [...tasks].reverse() }]
  return (
    <div className="acPages">
      <button className="acLink acBack" onClick={() => navigate('/courses')}>
        <ChevronLeft size={16} /> Back to courses
      </button>
      <div className="pageHead">
        <div>
          <h1>
            {course.code} · {course.name}
          </h1>
          <p>
            {course.instructor} · Section {course.section} · {course.room}
          </p>
        </div>
        <div className="actions">
          {learner ? (
            <button
              className="btn"
              aria-pressed={pinned}
              disabled={busy}
              onClick={() =>
                save(
                  (d) => {
                    if (pinned) delete d.preferences[key]
                    else d.preferences[key] = 'yes'
                  },
                  pinned ? 'Removed from favorites' : 'Added to favorites',
                )
              }
            >
              <Star size={16} fill={pinned ? 'currentColor' : 'none'} />
              {pinned ? 'Favorited' : 'Favorite'}
            </button>
          ) : null}
          <button
            className="btn primary"
            onClick={() => open(view === 'instructor' ? '/gradebook' : '/risk')}
          >
            {view === 'instructor' ? 'Open gradebook' : 'View risk signals'}
          </button>
        </div>
      </div>
      <section className="panel acBox">
        <div className="acMetrics">
          <span>
            {learner ? 'Your average' : 'Class average'}
            <strong>{avg}</strong>
          </span>
          <span>
            {learner ? 'Open tasks' : 'Students'}
            <strong>{learner ? active.length : roster.length}</strong>
          </span>
          <span>
            Graded results<strong>{grades.length}</strong>
          </span>
        </div>
        <p className="acNote">
          {intersection && `Showing students enrolled in all selected courses (${intersection}). `}
          Average of recorded percentages. Ungraded work is excluded.
        </p>
        {history.length > 1 && (
          <div className="acResultHistory" role="group" aria-label="Recent graded assessments">
            {history.map(({ task, scores }) => {
              const value = averageGrade(scores)
              const label = task.title + ' · ' + dateLabel(task.due) + ' · ' + value
              return (
                <div key={task.id} aria-label={label} title={label}>
                  <strong>{value}</strong>
                  <div className="acTrack">
                    <i style={{ width: value }} />
                  </div>
                  <span>{format(task.due, 'MMM d')}</span>
                </div>
              )
            })}
          </div>
        )}
      </section>
      <div className="acGrid acDetail">
        {sections.map(({ title, items }) => (
          <section key={title} className="panel acBox">
            <h2>{title}</h2>
            {!items.length && (
              <p className="acEmpty">
                {title === 'Open tasks' ? 'You’re all caught up.' : 'No results yet.'}
              </p>
            )}
            {items.map((t) => {
              const marks = grades.filter((g) => g.taskId === t.id)
              const closed = done.has(t.id)
              const overdue = !closed && Date.parse(t.due) < Date.now()
              return (
                <div className="acLine" key={t.id}>
                  {learner && !marks.length && (
                    <input
                      type="checkbox"
                      checked={closed}
                      aria-label={'Mark ' + t.title + (closed ? ' incomplete' : ' complete')}
                      disabled={busy}
                      onChange={() => toggleDone(t.id)}
                    />
                  )}
                  <div className="acGrow">
                    <strong>{t.title}</strong>
                    <span className="acSmall">
                      {t.kind} · {dateLabel(t.due)}
                      {learner && overdue ? ' · Overdue' : ''}
                    </span>
                  </div>
                  {learner ? (
                    !closed ? (
                      <button
                        className="acLink"
                        onClick={() => open('/planner?new=1&task=' + encodeURIComponent(t.id))}
                      >
                        <CalendarPlus size={16} /> Plan
                      </button>
                    ) : marks.length ? (
                      <div className="acEnd">
                        <strong>{fmt(marks[0].pct)}%</strong>
                        <span className="acSmall">
                          {marks[0].points} / {t.maxPoints}
                        </span>
                      </div>
                    ) : (
                      <span className="acSmall">Awaiting grade</span>
                    )
                  ) : (
                    <div className="acEnd">
                      <strong>{averageGrade(marks.map((g) => g.pct))}</strong>
                      <span className="acSmall">
                        {marks.length} of {roster.filter((s) => isAssigned(s, t)).length} graded
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        ))}
        {!learner && (
          <section className="panel acBox">
            <h2>Section roster</h2>
            {!roster.length && (
              <p className="acEmpty">
                {intersection ? 'No students match all selected courses.' : 'No students enrolled yet.'}
              </p>
            )}
            {roster.map((s) => {
              const marks = grades.filter((g) => g.studentId === s.id)
              return (
                <div className="acLine" key={s.id}>
                  <div className="acGrow">
                    <button
                      className="acLink"
                      onClick={() =>
                        open(
                          (view === 'instructor' ? '/students' : '/risk') +
                            '?student=' +
                            encodeURIComponent(s.id),
                        )
                      }
                    >
                      {studentLabel(s, data.students)}
                    </button>
                    <span className="acSmall">
                      {s.year} · {count(marks.length, 'grade')}
                    </span>
                  </div>
                  <strong>{averageGrade(marks.map((g) => g.pct))}</strong>
                </div>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}

export function Workload() {
  const { data, student, scope, navigate, save, busy } = useWorkspace()
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState(false)
  if (!student) return <div className="panel acEmpty">Select a student to view their workload.</div>
  const start = monday(offset),
    end = addDays(start, 7)
  const key = student.id + ':target',
    target = Number(data.preferences[key]) || 14
  const courses = data.courses.filter(
    (c) => student.courseIds.includes(c.id) && includesCourse(scope, c.id),
  )
  const assignedTasks = new Set(data.tasks.filter((t) => isAssigned(student, t)).map((t) => t.id))
  const lessons = data.plans.filter(
    (p) =>
      p.studentId === student.id &&
      student.courseIds.includes(p.courseId) &&
      (!p.taskId || assignedTasks.has(p.taskId)),
  )
  const week = lessons.filter((p) => new Date(p.start) >= start && new Date(p.start) < end)
  const done = week.filter((p) => p.done)
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const blocks = week.filter((p) => includesCourse(scope, p.courseId))
  const completed = blocks.filter((p) => p.done)
  const weekDays = days.map((d) => {
    const plans = blocks.filter((p) => isSameDay(p.start, d))
    return { date: d, hours: hours(plans), logged: hours(plans.filter((p) => p.done)) }
  })
  const max = Math.max(1, ...weekDays.map((d) => d.hours))
  const activeDays = new Set(lessons.filter((p) => p.done).map((p) => dayKey(new Date(p.start))))
  let streak = 0
  const latest = activeDays.has(dayKey(new Date())) ? new Date() : addDays(new Date(), -1)
  while (activeDays.has(dayKey(addDays(latest, -streak)))) streak++
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Study workload</h1>
          <p>Hours are based on the duration of your study blocks.</p>
        </div>
        <div className="actions">
          <CourseFilter label="Study time by course" />
          <button className="btn primary" onClick={() => navigate('/planner?new=1')}>
            <Plus size={17} />
            Add study block
          </button>
        </div>
      </div>
      <WeekPicker offset={offset} change={setOffset} />
      <section className="panel acBox">
        <div className="acSpread">
          <h2>Weekly goal · all courses</h2>
          <button className="acLink" onClick={() => setEditing(true)}>
            <Pencil size={15} />
            Edit goal
          </button>
        </div>
        <div className="acMetrics">
          <span>
            Completed
            <strong>
              {timeLabel(hours(done))} / {target}h
            </strong>
          </span>
          <span>
            Still planned<strong>{timeLabel(hours(week) - hours(done))}</strong>
          </span>
          <span>
            Current streak<strong>{count(streak, 'day')}</strong>
          </span>
        </div>
        <div className="acTrack">
          <i style={{ width: Math.min(100, (hours(done) / target) * 100) + '%' }} />
        </div>
      </section>
      <div className="acGrid">
        <section className="panel acBox">
          <h2>Daily study time</h2>
          <p className="acNote">
            {timeLabel(hours(completed))} completed of {timeLabel(hours(blocks))} scheduled
          </p>
          <div className="acBars">
            {weekDays.map((d) => (
              <div key={dayKey(d.date)} className="acBarRow">
                <span>{format(d.date, 'EEE')}</span>
                <div className="acTrack">
                  <i style={{ width: (d.hours / max) * 100 + '%' }}>
                    <b style={{ width: d.hours ? (d.logged / d.hours) * 100 + '%' : '0%' }} />
                  </i>
                </div>
                <span>
                  {timeLabel(d.logged)} / {timeLabel(d.hours)}
                </span>
              </div>
            ))}
          </div>
        </section>
        <section className="panel acBox">
          <h2>Time by course</h2>
          <p className="acNote">Completed / scheduled</p>
          {courses.map((c) => {
            const groups = blocks.filter((p) => p.courseId === c.id)
            return (
              <div className="acLine" key={c.id}>
                <span className={'acCode acTone-' + c.color}>{c.code}</span>
                <div className="acGrow">
                  <strong>{c.name}</strong>
                  <span className="acSmall">{count(groups.length, 'study block')}</span>
                </div>
                <strong>
                  {timeLabel(hours(groups.filter((p) => p.done)))} / {timeLabel(hours(groups))}
                </strong>
              </div>
            )
          })}
          <button className="acLink" onClick={() => navigate('/planner')}>
            <CalendarDays size={16} />
            Open planner
          </button>
        </section>
      </div>
      {editing && (
        <Modal title="Weekly study goal" onClose={() => setEditing(false)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const goal = String(new FormData(e.currentTarget).get('target'))
              if (
                await save((d) => {
                  d.preferences[key] = goal
                }, 'Study goal saved')
              )
                setEditing(false)
            }}
          >
            <label className="field">
              Hours per week
              <select name="target" defaultValue={target}>
                {[4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 30, 35, 40].map((h) => (
                  <option key={h} value={h}>
                    {h} hours
                  </option>
                ))}
              </select>
            </label>
            <div className="actions acGoalFooter">
              <button type="button" className="btn" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                Save goal
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

export function Cohorts() {
  const { data, student, scope, busy, save } = useWorkspace()
  const [q, setQ] = useState('')
  if (!student) return <div className="panel acEmpty">Select a student to see their study groups.</div>
  const visible = data.courses.filter(
    (c) => student.courseIds.includes(c.id) && includesCourse(scope, c.id),
  )
  const peers = data.students.filter(
    (s) => s.id !== student.id && visible.some((c) => s.courseIds.includes(c.id)),
  )
  const groups = visible.filter((c) => match(q, c.code, c.name, 'study circle'))
  const classmates = peers.filter((s) =>
    match(
      q,
      shortName(s.name),
      ...visible.filter((c) => s.courseIds.includes(c.id)).flatMap((c) => [c.code, c.name]),
    ),
  )
  const membership = (sid: string, cid: string) => data.preferences[sid + ':circle:' + cid] === 'yes'
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Study circles</h1>
          <p>Join a group for one of your courses.</p>
        </div>
        <div className="actions">
          <Find text="Find a circle or classmate" value={q} onChange={setQ} />
          <CourseFilter />
        </div>
      </div>
      <div className="acGrid">
        <section className="panel acBox">
          <h2>Groups for your courses</h2>
          {!groups.length && <p className="acEmpty">No matching groups.</p>}
          {groups.map((c) => {
            const joined = membership(student.id, c.id)
            const members = peers.filter((s) => s.courseIds.includes(c.id) && membership(s.id, c.id))
            return (
              <div key={c.id} className="acLine">
                <span className={'acCode acTone-' + c.color}>
                  <Users size={17} />
                </span>
                <div className="acGrow">
                  <strong>{c.name} study circle</strong>
                  <span className="acSmall">
                    {c.code} · {count(members.length + Number(joined), 'member')}
                  </span>
                </div>
                <button
                  className={joined ? 'btn' : 'btn primary'}
                  disabled={busy}
                  aria-label={(joined ? 'Leave ' : 'Join ') + c.name + ' study circle'}
                  onClick={() =>
                    save(
                      (d) => {
                        const key = student.id + ':circle:' + c.id
                        if (joined) delete d.preferences[key]
                        else d.preferences[key] = 'yes'
                      },
                      (joined ? 'Left ' : 'Joined ') + c.name + ' study circle',
                    )
                  }
                >
                  {joined ? (
                    <>
                      <Check size={15} />
                      Leave
                    </>
                  ) : (
                    'Join group'
                  )}
                </button>
              </div>
            )
          })}
        </section>
        <section className="panel acBox">
          <h2>Classmates</h2>
          {!classmates.length && <p className="acEmpty">No matching classmates.</p>}
          {classmates.map((s) => (
            <div className="acLine" key={s.id}>
              <span className="acMonogram">{s.name.charAt(0).toUpperCase()}</span>
              <div className="acGrow">
                <strong>{shortName(s.name)}</strong>
                <span className="acSmall">
                  {visible
                    .filter((c) => s.courseIds.includes(c.id))
                    .map((c) => c.code)
                    .join(' · ')}
                </span>
              </div>
              {visible.some(
                (c) =>
                  s.courseIds.includes(c.id) && membership(s.id, c.id) && membership(student.id, c.id),
              ) && <span className="acSmall">In your circle</span>}
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

export function TeachingSchedule() {
  const { data, scope, navigate } = useWorkspace()
  const [offset, setOffset] = useState(0)
  const [agenda, setAgenda] = useState(false)
  const start = monday(offset)
  const events = advisorEvents.filter(
    (e) => includesCourse(scope, e.courseId) && data.courses.some((c) => c.id === e.courseId),
  )
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Teaching schedule</h1>
          <p>{count(events.length, 'recurring session')} this week</p>
        </div>
        <div className="actions">
          <CourseFilter />
          <button
            className={'btn' + (!agenda ? ' primary' : '')}
            aria-pressed={!agenda}
            onClick={() => setAgenda(false)}
          >
            Week
          </button>
          <button
            className={'btn' + (agenda ? ' primary' : '')}
            aria-pressed={agenda}
            onClick={() => setAgenda(true)}
          >
            Agenda
          </button>
        </div>
      </div>
      <WeekPicker offset={offset} days={5} change={setOffset} />
      <section className={'panel acTimetable' + (agenda ? ' acAgenda' : '')}>
        {[0, 1, 2, 3, 4].map((day) => {
          const d = addDays(start, day)
          const list = events.filter((e) => e.day === day).sort((a, b) => a.start.localeCompare(b.start))
          return (
            <div className="acDay" key={day}>
              <h2 className={isSameDay(d, new Date()) ? 'acToday' : ''}>{format(d, 'EEE, MMM d')}</h2>
              {!list.length && <div className="acSmall">No sessions</div>}
              {list.map((e) => {
                const c = data.courses.find((c) => c.id === e.courseId)!
                return (
                  <button
                    key={e.id}
                    className={'acSession acTone-' + c.color}
                    onClick={() => navigate('/courses?course=' + encodeURIComponent(c.id))}
                  >
                    <span>
                      <Clock3 size={14} />
                      {e.start} – {e.end}
                    </span>
                    <strong>
                      {c.code} · {e.kind}
                    </strong>
                    <span>{e.room}</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </section>
    </div>
  )
}
