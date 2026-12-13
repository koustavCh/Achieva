import { Performance, CompareCourses } from './CourseReports'
import { taskDescription } from './task-details'
import { SectionRoster } from './SectionRoster'
import { termLabel, termOrder } from './course-identity'
import { CourseEditor, CourseActions } from './CourseEditor'
import { useEffect, useState } from 'react'
import { addDays, format, isSameDay, startOfWeek } from 'date-fns'
import {
  Activity,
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
import {
  courseSummary,
  courseMatches,
  courseOrders,
  compareCourses,
  type CourseOrder,
} from './course-list'
import { includesCourse, unrestricted } from './course-scope'
import {
  averageGrade,
  dateLabel,
  isAssigned,
  gradePercent,
  type Course,
  type Plan,
  type Student,
} from './types'
import './courses.css'

const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')
const monday = (offset: number) => addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), offset * 7)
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
  const { data, catalog, view, student, scope, navigate, setCourseId } = useWorkspace()
  const menuKey = 'ach-course-list-' + (view === 'student' ? student?.id : view)
  const [options, setOptions] = useState(() => {
    const defaults = { query: '', term: '', order: 'default' as CourseOrder }
    try {
      const parsed = JSON.parse(sessionStorage.getItem(menuKey) || '{}')
      return {
        ...defaults,
        term: typeof parsed.term === 'string' ? parsed.term : '',
        query: typeof parsed.query === 'string' ? parsed.query : '',
        order: Object.hasOwn(courseOrders, parsed.order)
          ? (parsed.order as CourseOrder)
          : defaults.order,
      }
    } catch {
      return defaults
    }
  })
  const { query, order } = options
  useEffect(() => {
    try {
      sessionStorage.setItem(menuKey, JSON.stringify(options))
    } catch {
      /* optional */
    }
  }, [menuKey, options])
  const setQuery = (query: string) => setOptions({ ...options, query })
  const teach = view === 'instructor'
  const [creating, setCreating] = useState(
    () => teach && new URLSearchParams(location.search).get('new') === '1',
  )
  useEffect(() => {
    if (creating && location.search === '?new=1')
      history.replaceState(history.state, '', '/courses')
  }, [creating])
  const [archived, setArchived] = useState(() => {
    try {
      return teach && sessionStorage.getItem('ach-archive') === 'yes'
    } catch {
      return false
    }
  })
  const showArchive = (value: boolean) => {
    try {
      sessionStorage.setItem('ach-archive', value ? 'yes' : 'no')
    } catch {
      /* optional */
    }
    setArchived(value)
  }
  const [status, setStatus] = useState('all')
  const learner = view === 'student'
  const selected =
    new URLSearchParams(location.search).get('course') ?? location.pathname.split('/courses/')[1]
  const courses = catalog.courses.filter(
    (c) => !!c.archived === archived && (!learner || student?.courseIds.includes(c.id)),
  )
  const terms = [
    ...new Set([...courses].sort((a, b) => termOrder(b) - termOrder(a)).map(termLabel)),
  ]
  const term = terms.includes(options.term) ? options.term : ''
  const found = (teach ? catalog.courses : courses).find((c) => c.id === selected)
  if (selected && !found)
    return (
      <div className="acPages panel">
        <h2>Course unavailable</h2>
        <p className="acNote">This section is archived, removed or outside your enrollments.</p>
        <button className="btn" onClick={() => navigate('/courses')}>
          Back to courses
        </button>
      </div>
    )
  if (found)
    return (
      <CoursePage
        key={found.id}
        after={(value) => {
          showArchive(value)
          setOptions({ ...options, term: '', query: '' })
          try {
            sessionStorage.setItem(menuKey, JSON.stringify({ ...options, term: '', query: '' }))
          } catch {
            /* optional */
          }
        }}
        course={found}
        learner={learner ? student : undefined}
      />
    )
  const pinned = (c: Course) =>
    learner && data.preferences[student?.id + ':favorite:' + c.id] === 'yes'
  const results = courses
    .filter(
      (c) =>
        (archived || includesCourse(scope, c.id)) &&
        (!term || termLabel(c) === term) &&
        courseMatches(c, query),
    )
    .map((c) =>
      courseSummary(
        archived ? catalog : data,
        c,
        archived ? unrestricted : scope,
        learner ? student : undefined,
      ),
    )
    .sort(
      (a, b) => Number(pinned(b.course)) - Number(pinned(a.course)) || compareCourses(a, b, order),
    )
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
        {teach && (
          <div className="actions courseLaunch">
            <button
              className="btn"
              aria-pressed={archived}
              onClick={() => {
                showArchive(!archived)
                setOptions({ ...options, term: '', query: '' })
              }}
            >
              {archived ? 'Active courses' : 'Archived courses'}
            </button>
            <CompareCourses
              results={results}
              group={
                !archived && scope.match === 'all' && scope.ids.length > 1
                  ? 'Enrolled in all of ' +
                    data.courses
                      .filter((c) => scope.ids.includes(c.id))
                      .map((c) => c.code)
                      .join(', ')
                  : 'Full section rosters'
              }
              show={(id) => navigate('/courses?course=' + encodeURIComponent(id))}
            />
            {!archived && (
              <button className="btn primary" onClick={() => setCreating(true)}>
                <Plus size={18} />
                Add course
              </button>
            )}
          </div>
        )}
      </div>
      {creating && (
        <CourseEditor
          close={() => setCreating(false)}
          created={() => {
            showArchive(false)
            try {
              sessionStorage.removeItem(menuKey)
            } catch {
              /* optional */
            }
          }}
        />
      )}
      {archived && (
        <p className="archivedNotice">
          Archived courses · Review a section or restore it to resume grading and risk checks.
          Active course filters do not apply here.
        </p>
      )}
      <div className="courseTools">
        <Find text="Search courses or instructors" value={query} onChange={setQuery} />
        {!archived && <CourseFilter />}
        <select
          aria-label="Filter by semester"
          value={term}
          onChange={(e) => setOptions({ ...options, term: e.target.value })}
        >
          <option value="">All semesters</option>
          {terms.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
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
        <select
          aria-label="Sort courses"
          value={order}
          onChange={(e) => setOptions({ ...options, order: e.target.value as CourseOrder })}
        >
          {Object.entries(courseOrders)
            .filter(([k]) => !learner || !['largest', 'smallest'].includes(k))
            .map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
        </select>
      </div>
      <div className="acSpread courseSummaryLine">
        <span role="status">
          {count(results.length, 'section')}{' '}
          {results.length < courses.length ? 'of ' + courses.length : ''}
        </span>
        {(query ||
          term ||
          (!archived && scope.ids.length > 0) ||
          order !== 'default' ||
          status !== 'all') && (
          <button
            className="acLink"
            onClick={() => {
              if (!archived) setCourseId('all')
              setOptions({ query: '', term: '', order: 'default' })
              setStatus('all')
            }}
          >
            Reset filters
          </button>
        )}
      </div>
      {results.length === 0 && (
        <div className="panel acEmpty">
          {courses.length
            ? 'No courses match your filters.'
            : archived
              ? 'No archived courses.'
              : teach
                ? 'Add a course or restore an archived section to get started.'
                : 'No course enrollments yet.'}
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
                {c.semester ? ' · ' + termLabel(c) : ''}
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

function CoursePage({
  course,
  learner,
  after,
}: {
  course: Course
  learner?: Student
  after: (archived: boolean) => void
}) {
  const {
    data: activeData,
    catalog,
    navigate,
    save,
    busy,
    view,
    scope,
    setCourseId,
  } = useWorkspace()
  const data = course.archived ? catalog : activeData
  // A direct link may point outside the remembered list selection.
  const detailScope = includesCourse(scope, course.id) ? scope : unrestricted
  const intersection =
    !learner && detailScope.match === 'all' && detailScope.ids.length > 1
      ? data.courses
          .filter((c) => includesCourse(detailScope, c.id))
          .map((c) => c.code)
          .join(', ')
      : ''
  const summary = courseSummary(data, course, detailScope, learner)
  const { tasks, grades, roster, done, active, avg } = summary
  const key = learner?.id + ':favorite:' + course.id,
    pinned = data.preferences[key] === 'yes'
  const toggleDone = (id: string) => {
    if (!learner) return
    void save(
      (draft) => {
        const current = draft.completed[learner.id] ?? []
        draft.completed[learner.id] = done.has(id)
          ? current.filter((x) => x !== id)
          : [...current, id]
      },
      done.has(id) ? 'Task reopened' : 'Task completed',
    )
  }
  const open = (path: string) => {
    if (detailScope.ids.length <= 1) setCourseId(course.id)
    // Preserve the target even if Back restores the link with a different shared filter.
    if (path.startsWith('/gradebook') || path.startsWith('/risk')) {
      navigate(
        path + (path.includes('?') ? '&' : '?') + 'focusCourse=' + encodeURIComponent(course.id),
      )
    } else navigate(path)
  }
  const canGrade = view === 'instructor' && !course.archived
  const inspect = (taskId: string) => open('/gradebook?task=' + encodeURIComponent(taskId))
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
            {course.instructor} · Section {course.section}
            {course.semester ? ' · ' + termLabel(course) : ''} · {course.room}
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
          {canGrade && (
            <button className="btn" onClick={() => open('/risk')}>
              <Activity size={16} />
              View risk signals
            </button>
          )}
          {!course.archived && (
            <button
              className="btn primary"
              onClick={() => open(view === 'instructor' ? '/gradebook' : '/risk')}
            >
              {view === 'instructor' ? 'Open gradebook' : 'View risk signals'}
            </button>
          )}
        </div>
      </div>
      {view === 'instructor' && <CourseActions course={course} after={after} />}
      {course.archived && (
        <p className="archivedNotice">
          Archived section · Restore this course to resume grading, enrollment and risk checks.
        </p>
      )}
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
              const label = task.title + ' · ' + taskDescription(task, data.tasks) + ' · ' + value
              const bar = (
                <>
                  <strong>{value}</strong>
                  <span className="acTrack">
                    <i style={{ width: value }} />
                  </span>
                  <span>{format(task.due, 'MMM d')}</span>
                </>
              )
              return canGrade ? (
                <button
                  className="crHistory"
                  key={task.id}
                  aria-label={'Review grades for ' + label}
                  title={label}
                  onClick={() => inspect(task.id)}
                >
                  {bar}
                </button>
              ) : (
                <div key={task.id} aria-label={label} title={label}>
                  {bar}
                </div>
              )
            })}
          </div>
        )}
        {view === 'instructor' && (
          <Performance
            summary={summary}
            group={intersection ? 'Enrolled in all of ' + intersection : 'Full section roster'}
            highRisk={() => open('/risk?level=High')}
          />
        )}
      </section>
      <div className="acGrid acDetail">
        {sections.map(({ title, items }) => (
          <section key={title} className="panel acBox">
            <div className="acSpread">
              <h2>{title}</h2>
              {canGrade && (
                <button className="acLink" onClick={() => open('/gradebook?new=1')}>
                  <Plus size={16} />
                  Add task
                </button>
              )}
            </div>
            {canGrade && !!items.length && (
              <p className="acNote">Select an assessment to open its grades.</p>
            )}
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
                    {canGrade ? (
                      <button
                        className="acLink crAssessment"
                        aria-label={
                          'Open grades for ' + t.title + ' · ' + taskDescription(t, data.tasks)
                        }
                        onClick={() => inspect(t.id)}
                      >
                        {t.title}
                      </button>
                    ) : (
                      <strong>{t.title}</strong>
                    )}
                    <span className="acSmall">
                      {t.kind} · {canGrade ? taskDescription(t, data.tasks) : dateLabel(t.due)}
                      {learner && overdue ? ' · Overdue' : ''}
                    </span>
                    {canGrade && (
                      <button
                        className="acLink crTaskRisk"
                        aria-label={
                          'Risk signals for ' + t.title + ' · ' + taskDescription(t, data.tasks)
                        }
                        onClick={() => open('/risk?task=' + encodeURIComponent(t.id))}
                      >
                        <Activity size={14} />
                        Risk signals
                      </button>
                    )}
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
                        <strong>{gradePercent(marks[0], t)}</strong>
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
            <div className="acSpread">
              <h2>Section roster</h2>
              {view === 'instructor' && !course.archived && (
                <SectionRoster course={course} filtered={!!intersection} />
              )}
            </div>
            {!roster.length && (
              <p className="acEmpty">
                {intersection
                  ? 'No students match all selected courses.'
                  : 'No students enrolled yet.'}
              </p>
            )}
            {roster.map((s) => {
              const marks = grades.filter((g) => g.studentId === s.id)
              return (
                <div className="acLine" key={s.id}>
                  <div className="acGrow">
                    {course.archived ? (
                      <strong>{studentLabel(s, data.students)}</strong>
                    ) : (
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
                    )}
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
          <button
            className="btn primary"
            disabled={!courses.length}
            onClick={() => navigate('/planner?new=1')}
          >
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
  if (!student)
    return <div className="panel acEmpty">Select a student to see their study groups.</div>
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
  const membership = (sid: string, cid: string) =>
    data.preferences[sid + ':circle:' + cid] === 'yes'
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
            const members = peers.filter(
              (s) => s.courseIds.includes(c.id) && membership(s.id, c.id),
            )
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
                  s.courseIds.includes(c.id) &&
                  membership(s.id, c.id) &&
                  membership(student.id, c.id),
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
          const list = events
            .filter((e) => e.day === day)
            .sort((a, b) => a.start.localeCompare(b.start))
          return (
            <div className="acDay" key={day}>
              <h2 className={isSameDay(d, new Date()) ? 'acToday' : ''}>
                {format(d, 'EEE, MMM d')}
              </h2>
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
