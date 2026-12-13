import { taskQualifier } from './task-details'
import { signalTaskLabels } from './signal-task-labels'
import { useState, useMemo, useEffect } from 'react'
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
import { searchKey, studentLabel } from './student-identity'
import { includesCourse, matchesStudent } from './course-scope'
import { setPlanDone } from './plan-actions'
import { gradeEntryHint, percentShares, upcomingTasks } from './overview-data'
import {
  averageGrade,
  meanGrade,
  isAssigned,
  rawScore,
  dateLabel,
  type Risk,
  type Course,
  type Task,
  type Student,
} from './types'
import { MODEL_INFO, riskPercent } from './risk'
import { useWorkspace, Modal } from './workspace'

const day = 86400000
const stamp = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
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
    const upcoming = upcomingTasks(
      tasks,
      Date.now(),
      personal ? new Set(open.map((r) => r.taskId)) : undefined,
    )
    const high = [...priority.values()].filter((r) => r.level === 'High')
    return { selected, list, grades, open, priority, upcoming, high, byId }
  }, [data, student, view, scope, risks])
}
function AddMenu() {
  const { navigate, view, data, scope, student } = useWorkspace()
  const [visible, show] = useState(false)
  useEffect(() => {
    const outside = (e: Event) => {
      if (!(e.target as Element).closest('.quickAdd')) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') show(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', esc)
    }
  }, [])
  if (view === 'advisor') return null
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
      <button className="btn primary" aria-expanded={visible} onClick={() => show(!visible)}>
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
  to,
}: {
  icon: typeof Activity
  label: string
  value: string
  detail: string
  tone: string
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
    </button>
  )
}
function Chart({ grades }: { grades: ReturnType<typeof useOverview>['grades'] }) {
  const [weeks, setWeeks] = useState(8)
  const series = useMemo(() => {
    const end = new Date()
    end.setHours(23, 59, 59, 999)
    return Array.from({ length: weeks }, (_, i) => {
      const last = new Date(end)
      last.setDate(last.getDate() - 7 * (weeks - i - 1))
      const first = new Date(last)
      first.setDate(last.getDate() - 7)
      const current = grades.filter(
        (g) => Date.parse(g.task.due) > +first && Date.parse(g.task.due) <= +last,
      )
      const mean = (kind: string) => {
        const marks = current.filter((g) => g.task.kind === kind)
        return meanGrade(marks.map((g) => g.pct))
      }
      return { name: stamp(last), Quizzes: mean('Quiz'), Assignments: mean('Assignment') }
    })
  }, [weeks, grades])
  const marks = series
    .flatMap((s) => [s.Quizzes, s.Assignments])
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
      <div className="gradeChart" aria-label="Average grade percentages by week ending">
        {!marks.length ? (
          <div className="blank">No quiz or assignment grades in this period.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 9, left: 0, right: 20, bottom: 1 }}>
              <defs>
                {['#4766f2', '#1bb2a5'].map((color, i) => (
                  <linearGradient key={i} id={'grade' + i} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.15} />
                    <stop offset="98%" stopColor={color} stopOpacity={0.006} />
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
                formatter={(v: number) => v + '%'}
                contentStyle={{
                  border: '1px solid #e2e6ee',
                  borderRadius: 13,
                  boxShadow: '0 6px 22px #1224530d',
                  fontSize: 13,
                }}
              />
              {['Quizzes', 'Assignments'].map((key, i) => (
                <Area
                  key={key}
                  isAnimationActive={false}
                  dataKey={key}
                  type="monotone"
                  strokeWidth={2.8}
                  stroke={i ? '#18ad9e' : '#405ff2'}
                  fill={'url(#grade' + i + ')'}
                  dot={{ r: 3.4, strokeWidth: 2, fill: '#fff' }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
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
        <Modal title="How risk is calculated" onClose={() => setInfo(false)}>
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
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0])
          .join('')}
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
            {data.courses.find((c) => c.id === t.courseId)?.code} · {t.kind} ·{' '}
            {taskQualifier(t, data.tasks, '') || (
              <>
                {expanded &&
                  due.toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  }) + ' · '}
                {due.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
              </>
            )}
          </span>
        </span>
        <ChevronRight size={16} />
      </button>
    )
  })
}
function Upcoming({ tasks, onOpen }: { tasks: Task[]; onOpen: () => void }) {
  return (
    <section className="panel upcomingPanel">
      <div className="acTitle">
        <h2>Upcoming tasks</h2>
        <button className="textLink" onClick={onOpen}>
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
    <Modal title={title} onClose={onClose}>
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
  const { view, data, student, navigate, scope, save, busy } = useWorkspace()
  const { selected, list, grades, open, priority, high, upcoming, byId } = useOverview()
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
  const taskLabel = useMemo(
    () => signalTaskLabels(data.tasks, data.courses),
    [data.tasks, data.courses],
  )
  const plans = data.plans
    .filter(
      (p) =>
        p.studentId === student?.id &&
        includesCourse(scope, p.courseId) &&
        (!p.taskId || byId.has(p.taskId)) &&
        !p.done,
    )
    .sort((a, b) => a.start.localeCompare(b.start))
  const [showUpcoming, setUpcoming] = useState(false)
  const openUpcoming = () => setUpcoming(true)
  const highCount = open.filter((r) => r.level === 'High').length
  const thisWeek = upcoming.filter((t) => Date.parse(t.due) <= Date.now() + 7 * day).length
  return (
    <div className="overview">
      <div className="pageHead">
        <div>
          <h1>
            {personal
              ? 'Welcome, ' + student?.name.split(' ')[0]
              : teach
                ? 'Instructor overview'
                : 'Advisor overview'}
          </h1>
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
            detail="Enrolled sections"
            to="/courses"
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
          to={teach ? '/gradebook' : '/courses'}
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
          to="/risk?level=High"
          tone="peach"
        />
        <Metric
          icon={personal ? CalendarDays : ClipboardList}
          label={personal ? 'Study plans' : 'Upcoming tasks'}
          value={String(personal ? plans.length : upcoming.length)}
          detail={personal ? 'Planned sessions' : thisWeek + ' due in the next 7 days'}
          to={personal ? '/planner' : openUpcoming}
          tone="mauve"
        />
      </div>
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
            {plans.length ? (
              plans.slice(0, 5).map((p) => {
                const linked = p.taskId && byId.get(p.taskId)
                const qualifier = linked ? taskLabel(linked).qualifier : ''
                return (
                  <div className="planRow" key={p.id}>
                    <input
                      aria-label={'Complete ' + p.title + qualifier}
                      type="checkbox"
                      disabled={busy}
                      checked={false}
                      onChange={() =>
                        void save((d) => setPlanDone(d, p.id, true), 'Study session completed')
                      }
                    />
                    <div>
                      <b>{p.title}</b>
                      <p>
                        {dateLabel(p.start)} · {p.minutes} min
                      </p>
                      {linked && qualifier && (
                        <p>
                          Linked task · {linked.title}
                          {qualifier}
                        </p>
                      )}
                    </div>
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
          </section>
        ) : (
          <section className="panel watchPanel">
            <div className="acTitle">
              <h2>Students to watch</h2>
              <button className="textLink" onClick={() => navigate('/risk')}>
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
        <Upcoming tasks={upcoming} onOpen={openUpcoming} />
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
export function AdvisorRoster() {
  const { selected, list, grades, priority } = useOverview(),
    { navigate } = useWorkspace()
  const [search, change] = useState(() =>
    typeof history.state?.advisorSearch === 'string' ? history.state.advisorSearch : '',
  )
  const needle = searchKey(search)
  const shown = list.filter((s) => searchKey(s.name + ' ' + s.email).includes(needle))
  return (
    <>
      <div className="pageHead">
        <div>
          <h1>Student roster</h1>
          <p>Assessment averages and the highest open risk for each student</p>
        </div>
        <CourseFilter label="Filter dashboard by course" />
      </div>
      <section className="panel">
        <div className="acTitle">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              const advisorSearch = e.target.value
              history.replaceState({ ...history.state, advisorSearch }, '')
              change(advisorSearch)
            }}
            placeholder="Search students"
            aria-label="Search students"
          />
          <span>
            {shown.length} {shown.length === 1 ? 'student' : 'students'}
          </span>
        </div>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Year</th>
                <th>Courses</th>
                <th>Quizzes</th>
                <th>Assignments</th>
                <th>Exams</th>
                <th>All grades</th>
                <th>Task risk</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s, i) => (
                <tr key={s.id}>
                  <td>
                    <button className="rowLink" onClick={() => navigate('/risk?student=' + s.id)}>
                      <Identity s={s} index={i} />
                    </button>
                  </td>
                  <td>{s.year}</td>
                  <td>
                    {selected
                      .filter((c) => s.courseIds.includes(c.id))
                      .map((c) => c.code)
                      .join(', ')}
                  </td>
                  {['Quiz', 'Assignment', 'Exam', ''].map((k) => (
                    <td key={k}>
                      {averageGrade(
                        grades
                          .filter((g) => g.studentId === s.id && (!k || g.task.kind === k))
                          .map((g) => g.pct),
                      )}
                    </td>
                  ))}
                  <td>
                    <RiskTag r={priority.get(s.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <p className="blank">No matching students.</p>}
        </div>
      </section>
    </>
  )
}
