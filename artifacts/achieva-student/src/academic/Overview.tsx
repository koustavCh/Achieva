import { taskQualifier } from './task-details'
import { courseLabels } from './signal-task-labels'
import { useState, useMemo } from 'react'
import {
  Activity,
  Users,
  CalendarDays,
  ChartNoAxesCombined,
  Plus,
  ChevronDown,
  ClipboardList,
  BookOpen,
  TriangleAlert,
  Info,
  BookCheck,
  ChevronRight,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { CourseFilter } from './CourseFilter'
import { initial, studentLabel } from './student-identity'
import { includesCourse, matchesStudent } from './course-scope'
import { repeatedTimes, sessionWhen, timeReferences } from './planner-time'
import { setPlanDone } from './plan-actions'
import { gradeEntryHint, pastDueTasks, percentShares, upcomingTasks } from './overview-data'
import {
  accountNames,
  averageGrade,
  meanLabel,
  kinds,
  type Kind,
  isAssigned,
  rawScore,
  type Risk,
  type Course,
  type Task,
  type Student,
} from './types'
import { MODEL_INFO, riskPercent } from './risk'
import { useMenuDismissal, useWorkspace, Modal } from './workspace'
import { gradeTrends, trendStyles } from './grade-trends'
import './student-overview.css'

const day = 86400000
const tones = ['#e5eaff', '#fce6d7', '#cef2ea', '#f3e2ff', '#ffdfeb']
const colors = { Low: '#25b79f', Moderate: '#ffba45', High: '#f16b73' }
const levels = ['Low', 'Moderate', 'High'] as const

function useOverview() {
  const { data, student, view, scope, risks } = useWorkspace()
  return useMemo(() => {
    const personal = view === 'student'
    const selected = data.courses.filter(
      (c) => includesCourse(scope, c.id) && (!personal || student?.courseIds.includes(c.id)),
    )
    const list = data.students.filter(
      (s) => (!personal || s.id === student?.id) && matchesStudent(scope, s),
    )
    const people = new Set(list.map((s) => s.id))
    const tasks = data.tasks.filter(
      (t) =>
        includesCourse(scope, t.courseId) && (!personal || (!!student && isAssigned(student, t))),
    )
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const grades = data.grades
      .filter((g) => people.has(g.studentId) && byId.has(g.taskId))
      .map((g) => ({ ...g, task: byId.get(g.taskId)!, pct: rawScore(g, byId.get(g.taskId)!) }))
    const recorded = new Set(grades.map((g) => g.studentId + '|' + g.taskId))
    const open = risks
      .filter(
        (r) =>
          people.has(r.studentId) &&
          byId.has(r.taskId) &&
          !recorded.has(r.studentId + '|' + r.taskId) &&
          !data.completed[r.studentId]?.includes(r.taskId),
      )
      .sort((a, b) => b.probability - a.probability)
    const priority = new Map<string, Risk>()
    open.forEach((r) => {
      if (!priority.has(r.studentId)) priority.set(r.studentId, r)
    })
    const now = Date.now()
    const openIds = personal ? new Set(open.map((r) => r.taskId)) : undefined
    const upcoming = upcomingTasks(tasks, now, openIds)
    const overdue = openIds ? pastDueTasks(tasks, now, openIds) : []
    const high = [...priority.values()].filter((r) => r.level === 'High')
    return { selected, list, grades, open, priority, upcoming, overdue, high, byId, now }
  }, [data, student, view, scope, risks])
}
function AddMenu() {
  const { navigate, view, data, scope, student } = useWorkspace()
  const [visible, show] = useState(false)
  const trigger = useMenuDismissal(visible, () => show(false))
  if (view === 'student')
    return (
      <button
        className="btn primary"
        disabled={!data.courses.some((c) => student?.courseIds.includes(c.id))}
        onClick={() => navigate('/planner?new=1')}
      >
        <Plus size={17} />
        Study plan
      </button>
    )
  const gradeHint = visible ? gradeEntryHint(data.students, data.tasks, scope) : ''
  return (
    <div className="quickAdd">
      <button
        ref={trigger}
        className="btn primary"
        aria-expanded={visible}
        onClick={() => show(!visible)}
      >
        <Plus size={18} />
        Add new
        <ChevronDown size={15} />
      </button>
      {visible && (
        <div className="drop">
          <button onClick={() => navigate('/courses?new=1')}>
            <BookOpen />
            Course
          </button>
          <button disabled={!data.courses.length} onClick={() => navigate('/students?new=1')}>
            <Users />
            Student
          </button>
          <button
            disabled={!!gradeHint}
            aria-describedby={gradeHint ? 'grade-entry-hint' : undefined}
            onClick={() => navigate('/gradebook?grade=1')}
          >
            <BookCheck />
            Grade
          </button>
          {gradeHint && (
            <div className="dropCaption" id="grade-entry-hint">
              {gradeHint}
            </div>
          )}
          <button disabled={!data.courses.length} onClick={() => navigate('/gradebook?new=1')}>
            <ClipboardList />
            Task
          </button>
        </div>
      )}
    </div>
  )
}
function Metric({
  icon: Icon,
  label,
  value,
  detail,
  tone,
  action,
  to,
}: {
  icon: typeof Activity
  label: string
  value: string
  detail: string
  tone: string
  action?: string
  to: string | (() => void)
}) {
  const { navigate } = useWorkspace()
  return (
    <button
      className={'acMetric ' + tone}
      onClick={typeof to === 'function' ? to : () => navigate(to)}
    >
      <span className="acMetricLabel">{label}</span>
      <span className="acMetricIcon">
        <Icon strokeWidth={1.9} size={21} />
      </span>
      <b>{value}</b>
      <span className="acDetail">{detail}</span>
      {action && <span className="metricAction">{action}</span>}
    </button>
  )
}
function CourseAverages({
  selected,
  grades,
  onClose,
}: Pick<ReturnType<typeof useOverview>, 'selected' | 'grades'> & { onClose: () => void }) {
  const { navigate, data } = useWorkspace()
  const names = courseLabels(data.courses)
  const grouped = new Map<string, number[]>()
  for (const { task, pct } of grades) {
    if (!grouped.has(task.courseId)) grouped.set(task.courseId, [])
    grouped.get(task.courseId)!.push(pct)
  }
  return (
    <Modal refreshSafe title="Course averages" onClose={onClose}>
      <div className="overviewAverages">
        <div className="combinedGrade">
          <span>Average grade</span>
          <strong>{averageGrade(grades.map((g) => g.pct))}</strong>
        </div>
        <p>
          {grades.length
            ? 'Each recorded assessment counts equally. Achieva averages the individual percentages across the selected courses. Course weights do not apply here.'
            : 'Your average will appear when an instructor records a grade in the selected courses.'}
        </p>
        {selected.map((course) => {
          const scores = grouped.get(course.id) ?? []
          return (
            <button
              key={course.id}
              className="gradeCourseRow"
              onClick={() =>
                navigate('/courses?course=' + encodeURIComponent(course.id) + '&from=overview')
              }
            >
              <span>
                <b>
                  {names.get(course.id)} · {course.name}
                </b>
                <small>
                  {scores.length
                    ? scores.length + (scores.length === 1 ? ' recorded grade' : ' recorded grades')
                    : 'No recorded grades'}
                </small>
              </span>
              <strong>{averageGrade(scores)}</strong>
              <ChevronRight size={16} aria-hidden />
            </button>
          )
        })}
        <div className="actions">
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" onClick={() => navigate('/courses?from=overview')}>
            View courses
          </button>
        </div>
      </div>
    </Modal>
  )
}

const trendValue = (value: number) => (Number.isInteger(value) ? value + '%' : meanLabel(value))

function Chart({ grades }: { grades: ReturnType<typeof useOverview>['grades'] }) {
  const [weeks, setWeeks] = useState(8)
  const { view } = useWorkspace()
  const personal = view === 'student'
  const [visible, setVisible] = useState<Kind[]>(kinds)
  const shown: Kind[] = personal ? visible : ['Quiz', 'Assignment']
  const today = new Date().setHours(0, 0, 0, 0)
  const series = useMemo(() => gradeTrends(grades, weeks, today), [weeks, grades, today])
  const marks = series
    .flatMap((point) => shown.map((kind) => point[trendStyles[kind].label]))
    .filter((v): v is number => v !== null)
  const low = Math.min(60, Math.max(0, Math.floor((Math.min(...marks) - 2) / 10) * 10))
  const ticks = Array.from({ length: 1 + (100 - low) / 10 }, (_, i) => low + i * 10)
  return (
    <section className="panel trendPanel">
      <div className="acTitle">
        <h2>Grade trends</h2>
        <select
          value={weeks}
          aria-label="Grade trend range"
          onChange={(e) => setWeeks(Number(e.target.value))}
        >
          {[4, 6, 8, 12].map((n) => (
            <option value={n} key={n}>
              Last {n} weeks
            </option>
          ))}
        </select>
      </div>
      {personal ? (
        <div className="trendKinds" role="group" aria-label="Assessment types shown on the chart">
          {kinds.map((kind) => {
            const { label, color } = trendStyles[kind]
            const pressed = visible.includes(kind)
            return (
              <button
                key={kind}
                aria-pressed={pressed}
                disabled={pressed && visible.length === 1}
                onClick={() =>
                  setVisible(kinds.filter((k) => (k === kind ? !pressed : visible.includes(k))))
                }
              >
                <i style={{ background: color }} />
                {label}
              </button>
            )
          })}
          {visible.length !== kinds.length && (
            <button className="textLink" onClick={() => setVisible(kinds)}>
              Show all
            </button>
          )}
        </div>
      ) : (
        <div className="chartKey">
          <span>
            <i />
            Quizzes
          </span>
          <span>
            <i />
            Assignments
          </span>
        </div>
      )}
      <div className="gradeChart">
        {!marks.length ? (
          <div className="blank">
            {personal
              ? 'No grades for the selected types in this period.'
              : 'No quiz or assignment grades in this period.'}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              accessibilityLayer
              aria-label="Average grades by week. Use the left and right arrow keys to explore weeks."
              data={series}
              margin={{ top: 9, left: 0, right: 20, bottom: 1 }}
            >
              <defs>
                {shown.map((kind) => (
                  <linearGradient key={kind} id={'grade' + kind} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={trendStyles[kind].color} stopOpacity={0.15} />
                    <stop offset="98%" stopColor={trendStyles[kind].color} stopOpacity={0.006} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid vertical={false} stroke="#e6ebf2" strokeDasharray="4 4" />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                minTickGap={12}
                tickMargin={12}
                tick={{ fontSize: 12, fill: '#69768d' }}
              />
              <YAxis
                axisLine={false}
                ticks={ticks}
                domain={[low, 100]}
                width={46}
                tickMargin={10}
                tick={{ fontSize: 12, fill: '#69768d' }}
                tickFormatter={(v) => v + '%'}
              />
              <Tooltip
                isAnimationActive={false}
                labelFormatter={(v) => 'Week ending ' + v}
                formatter={trendValue}
                contentStyle={{
                  border: '1px solid #e2e6ee',
                  borderRadius: 13,
                  boxShadow: '0 6px 22px #1224530d',
                  fontSize: 13,
                }}
              />
              {shown.map((kind) => (
                <Area
                  key={kind}
                  isAnimationActive={false}
                  dataKey={trendStyles[kind].label}
                  type="monotone"
                  strokeWidth={2.8}
                  stroke={trendStyles[kind].color}
                  fill={'url(#grade' + kind + ')'}
                  dot={{ r: 3.4, strokeWidth: 2, fill: '#fff' }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      {personal && (
        <p className="trendHint">
          Weekly averages use task due dates. Select a type to hide or show it.
        </p>
      )}
      {marks.length > 0 && (
        <details className="trendValues">
          <summary>Weekly grade values</summary>
          <div className="trendWeeks" role="region" aria-label="Weekly grade values" tabIndex={0}>
            <dl>
              {series.map((point) => (
                <div key={point.name}>
                  <dt>Week ending {point.name}</dt>
                  {shown.map((kind) => {
                    const { label } = trendStyles[kind]
                    const value = point[label]
                    return (
                      <dd key={kind}>
                        {label} <strong>{value === null ? 'No grades' : trendValue(value)}</strong>
                      </dd>
                    )
                  })}
                </div>
              ))}
            </dl>
          </div>
        </details>
      )}
    </section>
  )
}
function RiskChart({ open }: { open: Risk[] }) {
  const { navigate } = useWorkspace()
  const [info, setInfo] = useState(false),
    [focus, setFocus] = useState('')
  const parts = levels.map((level) => ({
    level,
    count: open.filter((r) => r.level === level).length,
  }))
  const shares = percentShares(parts.map((p) => p.count))
  let offset = 0
  return (
    <section className="panel riskPanel">
      <div className="acTitle">
        <h2>Risk distribution</h2>
        <button className="iconBtn" aria-label="About task risk" onClick={() => setInfo(true)}>
          <Info size={17} />
        </button>
      </div>
      <div className="riskGraph">
        <div className="ring">
          <svg viewBox="0 0 124 124" aria-label="Distribution of estimates on open tasks">
            {!open.length && (
              <circle cx="62" cy="62" r="51" fill="none" stroke="#edf1f6" strokeWidth="17" />
            )}
            {parts.map(({ level, count }) => {
              const start = offset,
                f = count / (open.length || 1)
              offset += f
              return count ? (
                <circle
                  key={level}
                  cx="62"
                  cy="62"
                  r="51"
                  fill="none"
                  pathLength="100"
                  stroke={colors[level]}
                  strokeWidth={focus === level ? 19 : 16}
                  strokeDasharray={
                    Math.max(0.05, f * 100 - (f === 1 ? 0 : Math.min(0.95, f * 25))) + ' 100'
                  }
                  strokeDashoffset={-start * 100}
                  transform="rotate(-90 62 62)"
                  onMouseEnter={() => setFocus(level)}
                  onMouseLeave={() => setFocus('')}
                  onClick={() => navigate('/risk?level=' + level)}
                >
                  <title>{level + ' · ' + count}</title>
                </circle>
              ) : null
            })}
          </svg>
          <div>
            <b>{focus ? parts.find((p) => p.level === focus)?.count : open.length}</b>
            <span>{focus ? focus + ' risk' : 'Open estimates'}</span>
          </div>
        </div>
        <div className="riskLegend">
          {parts.map(({ level, count }, i) => (
            <button
              key={level}
              onClick={() => navigate('/risk?level=' + level)}
              onMouseEnter={() => setFocus(level)}
              onMouseLeave={() => setFocus('')}
            >
              <i style={{ background: colors[level] }} />
              {level}
              <b>{count}</b>
              <span>{shares[i]}%</span>
            </button>
          ))}
        </div>
      </div>
      <div className="modelLine">
        <span>Illustrative model</span>
        <button className="textLink" onClick={() => navigate('/risk')}>
          View risk signals
        </button>
      </div>
      {info && (
        <Modal refreshSafe title="How risk is calculated" onClose={() => setInfo(false)}>
          <div className="acSettings">
            <p>{MODEL_INFO}</p>
            <p>
              Each estimate represents one student and one open task. An overdue task still counts
              until it is completed or graded. The upcoming list counts each future task once.
            </p>
            <p>
              Low is under 30%, moderate is 30% to under 60%, and high is 60% or more. Use estimates
              as prompts for a conversation.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => setInfo(false)}>
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
function Identity({ s, index }: { s: Student; index: number }) {
  const { data } = useWorkspace()
  return (
    <span
      className="acPerson"
      style={{
        maxWidth: '17rem',
        textAlign: 'left',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
      }}
    >
      <span aria-hidden="true" style={{ background: tones[index % tones.length], flexShrink: 0 }}>
        {s.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map(initial)
          .join('')
          .toUpperCase()}
      </span>
      {studentLabel(s, data.students)}
    </span>
  )
}
function RiskTag({ r }: { r?: Risk }) {
  return r ? (
    <span className={'acTag ' + r.level}>
      <i />
      {r.level} · {riskPercent(r.probability)}
    </span>
  ) : (
    <>—</>
  )
}
function TaskRows({ tasks, expanded = false }: { tasks: Task[]; expanded?: boolean }) {
  const { view, navigate, data } = useWorkspace()
  const names = courseLabels(data.courses)
  return tasks.map((t) => {
    const due = new Date(t.due)
    return (
      <button
        className="dueItem"
        key={t.id}
        onClick={() =>
          navigate(
            (view === 'instructor' ? '/gradebook?task=' : '/risk?task=') + encodeURIComponent(t.id),
          )
        }
      >
        <span className="dateBox">
          <span>{due.toLocaleString('en-US', { month: 'short' })}</span>
          {due.getDate()}
        </span>
        <span className="dueTitle">
          <b>{t.title}</b>
          <span>
            {names.get(t.courseId)} · {t.kind} ·{' '}
            {taskQualifier(t, data.tasks, '') || (
              <>
                {expanded &&
                  due.toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  }) + ' · '}
                {due.toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZoneName: repeatedTimes(due).length ? 'short' : undefined,
                })}
              </>
            )}
          </span>
        </span>
        <ChevronRight size={16} />
      </button>
    )
  })
}
function PastDue({ tasks }: { tasks: Task[] }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <section className="pastDueTasks">
      <div className="acTitle">
        <h2>Past due · {tasks.length}</h2>
        {tasks.length > 2 && (
          <button className="textLink" onClick={() => setExpanded(true)}>
            View all overdue
          </button>
        )}
      </div>
      <TaskRows tasks={tasks.slice(0, 2)} />
      {expanded && (
        <Modal refreshSafe title="Past due tasks" onClose={() => setExpanded(false)}>
          <div className="allDeadlines pastDueList">
            <p>Open a task to review its risk estimate or plan study time.</p>
            <TaskRows tasks={tasks} expanded />
          </div>
        </Modal>
      )}
    </section>
  )
}

function Upcoming({
  tasks,
  overdue,
  onOpen,
}: {
  tasks: Task[]
  overdue?: Task[]
  onOpen: () => void
}) {
  return (
    <section className="panel upcomingPanel">
      {!!overdue?.length && <PastDue tasks={overdue} />}
      <div className="acTitle">
        <h2>Upcoming tasks</h2>
        <button className="textLink" aria-label="View all upcoming tasks" onClick={onOpen}>
          View all
        </button>
      </div>
      {!tasks.length ? (
        <div className="blank">No upcoming tasks.</div>
      ) : (
        <TaskRows tasks={tasks.slice(0, 4)} />
      )}
    </section>
  )
}
function UpcomingList({
  tasks,
  courses,
  thisWeek,
  onClose,
}: {
  tasks: Task[]
  courses: Course[]
  thisWeek: number
  onClose: () => void
}) {
  const title =
    courses.length > 1 ? 'Upcoming tasks · ' + courses.length + ' courses' : 'Upcoming tasks'
  const courseLabel =
    courses.length === 1
      ? courses[0].code + ' · ' + courses[0].name
      : courses.map((c) => c.code).join(', ') || 'All courses'
  return (
    <Modal refreshSafe title={title} onClose={onClose}>
      <div className="allDeadlines">
        <p>
          {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'} · {courseLabel}
        </p>
        {!tasks.length && <div className="blank">No upcoming tasks.</div>}
        {thisWeek > 0 && (
          <section>
            <h3>Next 7 days</h3>
            <TaskRows tasks={tasks.slice(0, thisWeek)} expanded />
          </section>
        )}
        {tasks.length > thisWeek && (
          <section>
            <h3>Later</h3>
            <TaskRows tasks={tasks.slice(thisWeek)} expanded />
          </section>
        )}
      </div>
    </Modal>
  )
}
export function Overview() {
  const { view, data, student, navigate, scope, save, busy, profile } = useWorkspace()
  const greetingName = profile?.role === 'student' ? accountNames.student : student?.name
  const { selected, list, grades, open, priority, high, upcoming, overdue, byId, now } =
    useOverview()
  const personal = view === 'student',
    teach = view === 'instructor'
  let enrollmentDetail =
    selected.length === 1 ? 'In this course' : 'Across ' + selected.length + ' courses'
  if (!scope.ids.length) {
    const active = new Set(selected.map((c) => c.id))
    const enrolled = list.filter((s) => s.courseIds.some((id) => active.has(id))).length
    if (enrolled < list.length) enrollmentDetail = enrolled + ' with active enrollment'
  } else if (scope.ids.length === 2)
    enrollmentDetail = scope.match === 'all' ? 'In both courses' : 'In one or both courses'
  else if (scope.ids.length > 2)
    enrollmentDetail =
      (scope.match === 'all' ? 'In all ' : 'In any of ') + selected.length + ' courses'
  const watched = [...priority.values()].filter((r) => r.level !== 'Low').slice(0, 5)
  const courseNames = useMemo(() => courseLabels(data.courses), [data.courses])
  const planRefs = useMemo(
    () => timeReferences(data.plans.filter((p) => p.studentId === student?.id)),
    [data.plans, student?.id],
  )
  const plans = data.plans
    .filter(
      (p) =>
        p.studentId === student?.id &&
        includesCourse(scope, p.courseId) &&
        (!p.taskId || byId.has(p.taskId)) &&
        !p.done,
    )
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const [showGrades, setGrades] = useState(false)
  const enrolled = personal
    ? data.courses.filter((c) => student?.courseIds.includes(c.id)).length
    : 0
  const minutes = plans.reduce((sum, plan) => sum + plan.minutes, 0)
  const [showUpcoming, setUpcoming] = useState(false)
  const openUpcoming = () => setUpcoming(true)
  const highCount = open.filter((r) => r.level === 'High').length
  const thisWeek = upcoming.filter((t) => Date.parse(t.due) <= Date.now() + 7 * day).length
  return (
    <div className={personal ? 'overview studentOverview' : 'overview'}>
      <div className="pageHead">
        <div>
          <h1>{personal ? 'Welcome, ' + greetingName?.split(' ')[0] : 'Instructor overview'}</h1>
          <p>
            {new Date().toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </div>
        <div className="headActions">
          <CourseFilter label="Filter dashboard by course" />
          <AddMenu />
        </div>
      </div>
      <div className="overviewMetrics">
        {personal ? (
          <Metric
            icon={BookOpen}
            label="My courses"
            value={String(selected.length)}
            detail={
              scope.ids.length
                ? 'Selected from ' + enrolled + (enrolled === 1 ? ' course' : ' courses')
                : selected.length === 1
                  ? 'Enrolled section'
                  : 'Enrolled sections'
            }
            action="View courses"
            to="/courses?from=overview"
            tone="iris"
          />
        ) : (
          <Metric
            icon={Users}
            label="Total students"
            value={String(list.length)}
            detail={enrollmentDetail}
            to="/students"
            tone="iris"
          />
        )}
        <Metric
          icon={ChartNoAxesCombined}
          label="Average grade"
          value={averageGrade(grades.map((g) => g.pct))}
          detail={grades.length + (grades.length === 1 ? ' recorded grade' : ' recorded grades')}
          action={personal ? 'Compare courses' : undefined}
          to={teach ? '/gradebook' : () => setGrades(true)}
          tone="mint"
        />
        <Metric
          icon={TriangleAlert}
          label={personal ? 'High-risk tasks' : 'Students at risk'}
          value={String(personal ? highCount : high.length)}
          detail={
            personal
              ? 'Of ' + open.length + (open.length === 1 ? ' open task' : ' open tasks')
              : highCount + (highCount === 1 ? ' high-risk estimate' : ' high-risk estimates')
          }
          action={personal ? 'View high risk' : undefined}
          to="/risk?level=High"
          tone="peach"
        />
        <Metric
          icon={personal ? CalendarDays : ClipboardList}
          label={personal ? 'Study plans' : 'Upcoming tasks'}
          value={String(personal ? plans.length : upcoming.length)}
          detail={
            personal
              ? plans.length
                ? minutes + ' min unfinished'
                : 'No unfinished sessions'
              : thisWeek + ' due in the next 7 days'
          }
          action={personal ? 'View all plans' : undefined}
          to={personal ? '/planner?view=all' : openUpcoming}
          tone="mauve"
        />
      </div>
      {personal && showGrades && (
        <CourseAverages selected={selected} grades={grades} onClose={() => setGrades(false)} />
      )}
      <div className="overviewGrid">
        <Chart grades={grades} />
        <RiskChart open={open} />
        {personal ? (
          <section className="panel acPlans">
            <div className="acTitle">
              <h2>My study plans</h2>
              <button className="textLink" onClick={() => navigate('/planner')}>
                Study planner
              </button>
            </div>
            {plans.length > 0 && (
              <p className="planHint">
                Check a session when you finish studying. This leaves any linked task unchanged.
              </p>
            )}
            {plans.length ? (
              plans.slice(0, 5).map((p) => {
                const linked = p.taskId && byId.get(p.taskId)
                const course = courseNames.get(p.courseId) ?? p.courseId
                const context = linked
                  ? course + ' · ' + linked.title + taskQualifier(linked, data.tasks)
                  : course
                const time =
                  sessionWhen(p.start) + ' · ' + p.minutes + ' min' + (planRefs.get(p.id) ?? '')
                const start = Date.parse(p.start)
                const status =
                  start > now
                    ? 'Scheduled'
                    : start + p.minutes * 60_000 > now
                      ? 'In progress'
                      : 'Unfinished'
                return (
                  <div className="planRow" key={p.id}>
                    <input
                      aria-label={'Complete ' + p.title + ' · ' + context + ' · ' + time}
                      type="checkbox"
                      disabled={busy}
                      checked={false}
                      onChange={() =>
                        void save((d) => setPlanDone(d, p.id, true), 'Study session completed')
                      }
                    />
                    <div className="planIdentity">
                      <b>{p.title}</b>
                      <p>{context}</p>
                      <p>{time}</p>
                    </div>
                    <span className="planTiming" data-state={status}>
                      {status}
                    </span>
                  </div>
                )
              })
            ) : (
              <div className="blank">
                No planned sessions.{' '}
                <button
                  className="textLink"
                  disabled={!selected.length}
                  onClick={() => navigate('/planner?new=1')}
                >
                  Add a study plan
                </button>
              </div>
            )}
            {plans.length > 0 && (
              <div className="planFooter">
                <span>
                  {Math.min(plans.length, 5)} of {plans.length} unfinished
                </span>
                <button className="textLink" onClick={() => navigate('/planner?view=all')}>
                  View all plans
                </button>
              </div>
            )}
          </section>
        ) : (
          <section className="panel watchPanel">
            <div className="acTitle">
              <h2>Students to watch</h2>
              <button
                className="textLink"
                aria-label="View all student risk signals"
                onClick={() => navigate('/risk')}
              >
                View all
              </button>
            </div>
            {watched.length ? (
              <div className="tableWrap">
                <table>
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Course</th>
                      <th>Avg. grade</th>
                      <th>Task risk</th>
                    </tr>
                  </thead>
                  <tbody>
                    {watched.map((r, i) => {
                      const t = byId.get(r.taskId)!,
                        s = list.find((st) => st.id === r.studentId)!
                      return (
                        <tr key={s.id} onClick={() => navigate('/risk?student=' + s.id)}>
                          <td>
                            <button className="rowLink">
                              <Identity s={s} index={i} />
                            </button>
                          </td>
                          <td>{data.courses.find((c) => c.id === t.courseId)?.code}</td>
                          <td>
                            {averageGrade(
                              grades
                                .filter(
                                  (g) => g.studentId === s.id && g.task.courseId === t.courseId,
                                )
                                .map((g) => g.pct),
                            )}
                          </td>
                          <td>
                            <RiskTag r={r} />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="blank">No open tasks at moderate or high risk.</div>
            )}
          </section>
        )}
        <Upcoming tasks={upcoming} overdue={overdue} onOpen={openUpcoming} />
        {showUpcoming && (
          <UpcomingList
            tasks={upcoming}
            courses={scope.ids.length ? selected : []}
            thisWeek={thisWeek}
            onClose={() => setUpcoming(false)}
          />
        )}
      </div>
    </div>
  )
}
