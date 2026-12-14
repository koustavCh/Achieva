import { meetingDays, meetingsForCourse } from './class-meetings'
import { Performance, CompareCourses } from './CourseReports'
import { taskDeadline, taskDescription, taskQualifier } from './task-details'
import { recentResults } from './course-results'
import { SectionRoster } from './SectionRoster'
import { circleAction, circleCourseLabel, circleSearch, studyPeersFor } from './study-circles'
import { termLabel, termOrder } from './course-identity'
import { CourseEditor, CourseActions } from './CourseEditor'
import { useEffect, useState } from 'react'
import { addDays, format, isSameDay } from 'date-fns'
import { localDay, moveCalendar } from './planner-time'
import { saveWeeklyGoal, studyStreak, workloadSearch, workloadWeek } from './workload'
import {
  Activity,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  MapPin,
  Pencil,
  Plus,
  Search,
  Star,
  Users,
} from 'lucide-react'
import { useWorkspace, Modal } from './workspace'
import { CourseFilter } from './CourseFilter'
import { initial, studentLabel } from './student-identity'
import { listViewer } from './profile-client'
import {
  courseSummary,
  courseMatches,
  courseListOptions,
  readCourseLink,
  overviewCourseVisit,
  courseOrders,
  compareCourses,
  type CourseOrder,
} from './course-list'
import { includesCourse, unrestricted } from './course-scope'
import {
  averageGrade,
  isAssigned,
  gradePercent,
  type Course,
  type Plan,
  type Student,
} from './types'
import './courses.css'

const hours = (plans: Plan[]) => plans.reduce((sum, p) => sum + p.minutes, 0) / 60
const timeLabel = (hours: number) => {
  const mins = Math.round(hours * 60)
  return mins < 60
    ? mins + 'm'
    : Math.floor(mins / 60) + 'h' + (mins % 60 ? ' ' + (mins % 60) + 'm' : '')
}
const count = (num: number, word: string) => num + ' ' + word + (num === 1 ? '' : 's')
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
  start,
  current,
  change,
}: {
  start: Date
  current: boolean
  change: (date?: Date) => void
}) {
  const end = addDays(start, 6)
  return (
    <div className="acWeekPicker">
      <button
        className="btn"
        aria-label="Previous week"
        onClick={() => change(moveCalendar('week', start, -1))}
      >
        <ChevronLeft size={16} />
      </button>
      <strong>
        {format(start, start.getFullYear() === end.getFullYear() ? 'MMM d' : 'MMM d, yyyy')} –{' '}
        {format(end, 'MMM d, yyyy')}
      </strong>
      <button
        className="btn"
        aria-label="Next week"
        onClick={() => change(moveCalendar('week', start, 1))}
      >
        <ChevronRight size={16} />
      </button>
      {!current && (
        <button className="acLink" onClick={() => change()}>
          This week
        </button>
      )}
    </div>
  )
}

export function Courses() {
  const { data, catalog, profile, view, student, scope, navigate, setCourseId } = useWorkspace()
  const learner = view === 'student'
  const viewer = listViewer(profile, view, student?.id)
  const menuKey = 'ach-course-list-' + viewer
  const archiveKey = 'ach-archive-' + viewer
  const params = new URLSearchParams(location.search)
  const visit = overviewCourseVisit(params, learner ? student?.id : undefined, scope)
  const listPath = visit ? '/courses?from=overview' : '/courses'
  const selected = readCourseLink(location.pathname, params)
  const listKey = visit ? JSON.stringify([viewer, visit]) : menuKey
  const [options, setOptions] = useState(() => {
    try {
      const saved = history.state?.courseList
      if (learner && (visit || saved?.visit === listKey)) {
        return courseListOptions(saved, listKey)
      }
      return courseListOptions(JSON.parse(sessionStorage.getItem(menuKey) || '{}'))
    } catch {
      return courseListOptions(null)
    }
  })
  const { query, order } = options
  const status = learner ? (options.status ?? 'all') : 'all'
  useEffect(() => {
    // A detail page has no list controls. Do not overwrite the originating
    // visit if a different selection is active when the user returns.
    if (selected !== undefined) return
    if (learner) {
      try {
        history.replaceState({ ...history.state, courseList: { visit: listKey, ...options } }, '')
      } catch {
        // A browser may throttle history writes during a fast search.
      }
    }
    if (!visit) {
      try {
        sessionStorage.setItem(menuKey, JSON.stringify(options))
      } catch {
        // History still works when the browser disables session storage.
      }
    }
  }, [selected, learner, menuKey, visit, listKey, options])
  const setQuery = (query: string) => setOptions({ ...options, query })
  const teach = view === 'instructor'
  const [creating, setCreating] = useState(
    () => teach && selected === undefined && params.get('new') === '1',
  )
  useEffect(() => {
    if (creating && location.search === '?new=1')
      history.replaceState(history.state, '', '/courses')
  }, [creating])
  const [archived, setArchived] = useState(() => {
    try {
      return teach && sessionStorage.getItem(archiveKey) === 'yes'
    } catch {
      return false
    }
  })
  const showArchive = (value: boolean) => {
    try {
      sessionStorage.setItem(archiveKey, value ? 'yes' : 'no')
    } catch {
      /* optional */
    }
    setArchived(value)
  }
  const courses = catalog.courses.filter(
    (c) => !!c.archived === archived && (!learner || student?.courseIds.includes(c.id)),
  )
  const terms = [
    ...new Set([...courses].sort((a, b) => termOrder(b) - termOrder(a)).map(termLabel)),
  ]
  const term = terms.includes(options.term) ? options.term : ''
  const found = (teach ? catalog.courses : courses).find((c) => c.id === selected)
  if (selected !== undefined && !found)
    return (
      <div className="acPages panel">
        <h2>Course unavailable</h2>
        <p className="acNote">
          {selected === null
            ? 'This link does not identify a single course. Choose a section from the course list.'
            : 'This section is archived, removed or outside your enrollments.'}
        </p>
        <button className="btn" onClick={() => navigate(listPath, 'course-list')}>
          Back to courses
        </button>
      </div>
    )
  if (found)
    return (
      <CoursePage
        key={found.id}
        listPath={listPath}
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
    .sort((a, b) => compareCourses(a, b, order, pinned))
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
            onChange={(e) => setOptions(courseListOptions({ ...options, status: e.target.value }))}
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
                : 'No active courses.'}
        </div>
      )}
      <div className="acGrid">
        {results.map(({ course: c, avg, tasks, active, roster, grades }) => (
          <button
            key={c.id}
            className="panel acBox acCourse"
            onClick={() =>
              navigate(
                '/courses?course=' + encodeURIComponent(c.id) + (visit ? '&from=overview' : ''),
                'course-list',
              )
            }
          >
            <span className="acSpread">
              <span className={'acCode acTone-' + c.color}>
                <BookOpen size={16} />
                {c.code}
              </span>
              <span className="acSmall">
                {pinned(c) && (
                  <>
                    <Star size={15} fill="currentColor" aria-hidden="true" />
                    <span className="acFavoriteLabel">Favorite</span>
                  </>
                )}
                Section {c.section}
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
  listPath,
  course,
  learner,
  after,
}: {
  listPath: string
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
  const meetings = meetingsForCourse(course)
    .slice()
    .sort((a, b) => a.day - b.day || a.start.localeCompare(b.start))
  const meetingClock = (time: string) =>
    new Date('2000-01-01T' + time).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    })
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
    if (learner && path.startsWith('/risk')) {
      // The focus chip is temporary. Removing it should restore the student's
      // original selection, rather than leave an identical course filter behind.
      if (!includesCourse(scope, course.id)) setCourseId('all')
    } else if (!learner && detailScope.ids.length <= 1) setCourseId(course.id)
    // Preserve the target even if Back restores the link with a different shared filter.
    if (path.startsWith('/gradebook') || path.startsWith('/risk')) {
      navigate(
        path + (path.includes('?') ? '&' : '?') + 'focusCourse=' + encodeURIComponent(course.id),
      )
    } else navigate(path)
  }
  const canGrade = view === 'instructor' && !course.archived
  const inspect = (taskId: string) => open('/gradebook?task=' + encodeURIComponent(taskId))
  const history = recentResults(summary, !!learner)
  const [resultId, setResultId] = useState<string>()
  const selectedResult = history.find(({ task }) => task.id === resultId) ?? history.at(-1)
  const sections = learner
    ? [
        { title: 'Open tasks', items: active },
        { title: 'Completed & graded', items: tasks.filter((t) => done.has(t.id)).reverse() },
      ]
    : [{ title: 'Assessment results', items: [...tasks].reverse() }]
  return (
    <div className="acPages">
      <button className="acLink acBack" onClick={() => navigate(listPath, 'course-list')}>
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
      {meetings.length > 0 && !course.archived && (
        <section className="panel acBox meeting-overview">
          <h2>Class schedule</h2>
          {meetings.map((m, i) => (
            <div key={i}>
              <strong>
                {meetingDays[m.day]} · {m.kind}
              </strong>
              <span>
                {meetingClock(m.start)} – {meetingClock(m.end)} · {course.room}
              </span>
              {(m.from || m.until) && (
                <small>
                  {m.from ? 'From ' + m.from + ' ' : ''}
                  {m.until ? 'Through ' + m.until : ''}
                </small>
              )}
            </div>
          ))}
        </section>
      )}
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
          <>
            {!canGrade && <p className="acNote">Select a result to see assessment details.</p>}
            <div className="acResultHistory" role="group" aria-label="Recent graded assessments">
              {history.map(({ task, value, width }) => {
                const label = task.title + ' · ' + taskDescription(task, data.tasks) + ' · ' + value
                return (
                  <button
                    type="button"
                    className="crHistory"
                    key={task.id}
                    aria-label={canGrade ? 'Review grades for ' + label : label}
                    aria-pressed={canGrade ? undefined : selectedResult?.task.id === task.id}
                    title={label}
                    onClick={() => (canGrade ? inspect(task.id) : setResultId(task.id))}
                  >
                    <strong>{value}</strong>
                    <span className="acTrack">
                      <i style={{ width: width + '%' }} />
                    </span>
                    <span>{format(task.due, 'MMM d, yyyy')}</span>
                  </button>
                )
              })}
            </div>
            {!canGrade && selectedResult && (
              <p className="crResultDetails" role="status" aria-atomic="true">
                <strong>{selectedResult.task.title}</strong>
                {' · ' + taskDescription(selectedResult.task, data.tasks) + ' · '}
                <strong>{selectedResult.value}</strong>
              </p>
            )}
          </>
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
              const qualifier = taskQualifier(t, data.tasks)
              const overdue = !closed && Date.parse(t.due) <= Date.now()
              return (
                <div className="acLine" key={t.id}>
                  {learner && !marks.length && (
                    <input
                      type="checkbox"
                      checked={closed}
                      aria-label={
                        'Mark ' + t.title + qualifier + (closed ? ' incomplete' : ' complete')
                      }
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
                      {t.kind} ·{' '}
                      {canGrade || qualifier ? taskDescription(t, data.tasks) : taskDeadline(t)}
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
                        aria-label={'Plan study time for ' + t.title + qualifier}
                        onClick={() => navigate('/planner?new=1&task=' + encodeURIComponent(t.id))}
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
        {view === 'instructor' && (
          <section className="panel acBox">
            <div className="acSpread">
              <h2>Section roster</h2>
              {!course.archived && <SectionRoster course={course} filtered={!!intersection} />}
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
                        onClick={() => open('/students?student=' + encodeURIComponent(s.id))}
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
  // Only the undated view follows the clock. Keep the local date across rerenders.
  const [query, setQuery] = useState(() => window.location.search)
  function chooseWeek(next?: Date) {
    const search = workloadSearch(next)
    setQuery(search)
    window.history.replaceState(window.history.state, '', '/workload' + search)
  }
  const [editing, setEditing] = useState(false)
  if (!student) return <div className="panel acEmpty">Select a student to view their workload.</div>
  const today = new Date()
  const { days, contains, current, planner, addBlock } = workloadWeek(query, today)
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
  const week = lessons.filter((p) => contains(new Date(p.start)))
  const done = week.filter((p) => p.done)
  const blocks = week.filter((p) => includesCourse(scope, p.courseId))
  const completed = blocks.filter((p) => p.done)
  const weekDays = days.map((d) => {
    const plans = blocks.filter((p) => isSameDay(p.start, d))
    return { date: d, hours: hours(plans), logged: hours(plans.filter((p) => p.done)) }
  })
  const max = Math.max(1, ...weekDays.map((d) => d.hours))
  const streak = studyStreak(lessons, today)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Study workload</h1>
          <p>
            Each session counts in the week it starts in your time zone ({zone}). Completing a
            session logs study time. Mark the task complete separately in the planner.
          </p>
        </div>
        <div className="actions">
          <CourseFilter label="Study time by course" />
          <button
            className="btn primary"
            disabled={!courses.length}
            onClick={() => navigate(addBlock)}
          >
            <Plus size={17} />
            Add study block
          </button>
        </div>
      </div>
      <WeekPicker start={days[0]} current={current} change={chooseWeek} />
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
            Current streak<strong>{count(streak.days, 'day')}</strong>
          </span>
        </div>
        <div className="acTrack">
          <i style={{ width: Math.min(100, (hours(done) / target) * 100) + '%' }} />
        </div>
        <p className="workloadHint">
          Your streak counts consecutive days you marked a block complete, ending today or
          yesterday.
          {streak.legacy && ' Older blocks without a completion time use their scheduled date.'}
        </p>
      </section>
      <div className="acGrid">
        <section className="panel acBox">
          <h2>Daily study time</h2>
          <p className="acNote">
            {timeLabel(hours(completed))} completed of {timeLabel(hours(blocks))} scheduled
          </p>
          <div className="acBars">
            {weekDays.map((d) => (
              <div key={localDay(d.date)} className="acBarRow">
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
        <section className="panel acBox workloadBreakdown">
          <h2>Time by course</h2>
          {courses.length ? (
            <p className="acNote">Completed / scheduled</p>
          ) : (
            <p className="acEmpty">
              No active courses. You can add study blocks once an instructor enrolls you in an
              active course or restores an archived course.
            </p>
          )}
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
          <button className="acLink" onClick={() => navigate(planner)}>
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
              if (await saveWeeklyGoal(save, key, target, goal)) setEditing(false)
            }}
          >
            <p className="workloadHint">
              This goal applies to all courses and all weeks, including past weeks.
            </p>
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
  const { data, student, scope, busy, save, profile } = useWorkspace()
  const [q, setQ] = useState('')
  if (!student)
    return <div className="panel acEmpty">Select a student to see their study groups.</div>
  const enrolled = data.courses.filter((c) => student.courseIds.includes(c.id))
  if (!enrolled.length)
    return (
      <div className="acPages">
        <div className="pageHead"><h1>Study circles</h1></div>
        <div className="panel acEmpty" role="status">
          No active courses. Study circles will appear when an instructor enrolls you in an
          active section or restores one of your archived courses.
        </div>
      </div>
    )
  const visible = enrolled.filter((c) => includesCourse(scope, c.id))
  const membership = (sid: string, cid: string) =>
    data.preferences[sid + ':circle:' + cid] === 'yes'
  const rosterPreview = profile.role === 'instructor' && !student.demo
  const directory = data.studyPeers ??
    studyPeersFor(data, student.id, new Set(enrolled.map((c) => c.id)), rosterPreview)
  const peers = directory.filter((s) => visible.some((c) => s.courseIds.includes(c.id)))
  const { groups, classmates } = circleSearch(visible, peers, q)
  return (
    <div className="acPages">
      <div className="pageHead">
        <div>
          <h1>Study circles</h1>
          <p>
            {rosterPreview
              ? 'This instructor preview includes all classmates enrolled in each section.'
              : 'Only sample classmates appear here. Member counts include you when you join.'}
          </p>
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
            const { action, confirmation } = circleAction(c, joined)
            const members = peers.filter((s) => s.circleIds.includes(c.id))
            return (
              <div key={c.id} className="acLine">
                <span className={'acCode acTone-' + c.color}>
                  <Users size={17} />
                </span>
                <div className="acGrow">
                  <strong>{c.name} study circle</strong>
                  <span className="acSmall">
                    {circleCourseLabel(c)} · {count(members.length + Number(joined), 'member')}
                  </span>
                </div>
                <button
                  className={joined ? 'btn' : 'btn primary'}
                  disabled={busy}
                  aria-label={action}
                  onClick={() =>
                    save(
                      (d) => {
                        const key = student.id + ':circle:' + c.id
                        if (joined) delete d.preferences[key]
                        else d.preferences[key] = 'yes'
                      },
                      confirmation,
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
          {!classmates.length && (
            <p className="acEmpty">
              {q.trim() ? 'No matching classmates.' : rosterPreview
                ? 'No other students are enrolled in the selected courses.'
                : 'No sample classmates share these courses.'}
            </p>
          )}
          {classmates.map(({ peer, shared }) => (
            <div className="acLine" key={peer.name}>
              <span className="acMonogram" aria-hidden="true">{initial(peer.name).toUpperCase()}</span>
              <div className="acGrow">
                <strong>{peer.name}</strong>
                {shared.map((c) => (
                  <span className="acSmall circleCourse" key={c.id}>
                    <span>{circleCourseLabel(c)}</span>
                    {peer.circleIds.includes(c.id) && membership(student.id, c.id) && (
                      <span className="circleShared">In your circle</span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
