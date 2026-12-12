import { useMemo, useState } from 'react';
import { Activity, ArrowRight, BookOpen, CalendarDays, CheckCircle2, Clock3, GraduationCap, Search, Users } from 'lucide-react';
import { Link } from 'wouter';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { advisorCourses, advisorEvents, advisorStudents, assessmentChartData } from '../advisor-data';

const CHART_COLORS = { blue: '#0079F2', purple: '#795EFF', green: '#009118' };
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const fmtTime = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
};
function Heading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="subhead">{subtitle}</p></div>{action}</div>;
}
function Panel({ title, sub, action, children, className = '' }: { title: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><div className="panel-title"><div><h2>{title}</h2>{sub && <div className="panel-sub">{sub}</div>}</div>{action && <div className="title-actions">{action}</div>}</div>{children}</section>;
}
function AdvisorMetric({ Icon, label, value, note, color }: { Icon: typeof Users; label: string; value: string; note: string; color: string }) {
  return <div className="metric" data-testid={`metric-${label.toLowerCase().replaceAll(' ', '-')}`}><span className={`metric-icon ${color}`}><Icon /></span><div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-note">{note}</div></div></div>;
}
function PerformanceChart() {
  return <div className="advisor-chart" aria-label="Grouped bar chart comparing average midterm, Quiz 1, and Quiz 2 scores by course" data-testid="chart-course-performance">
    <ResponsiveContainer width="100%" height={270} debounce={0}>
      <BarChart data={assessmentChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }} barGap={4}>
        <CartesianGrid vertical={false} stroke="#efedf3" strokeDasharray="3 5" />
        <XAxis dataKey="course" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#777987' }} />
        <YAxis domain={[0, 100]} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#9697a3' }} tickFormatter={(value: number) => `${value}%`} />
        <Tooltip isAnimationActive={false} cursor={{ fill: '#f5f3fa' }} contentStyle={{ border: '1px solid #eceaf1', borderRadius: 9, fontSize: 11, boxShadow: '0 8px 22px #29293a12' }} formatter={(value: number) => [`${value}%`]} />
        <Legend verticalAlign="top" align="right" iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10, color: '#777987', paddingBottom: 10 }} />
        <Bar dataKey="midterm" name="Midterm" fill={CHART_COLORS.blue} fillOpacity={0.84} isAnimationActive={false} radius={[3, 3, 0, 0]} />
        <Bar dataKey="quiz1" name="Quiz 1" fill={CHART_COLORS.purple} fillOpacity={0.84} isAnimationActive={false} radius={[3, 3, 0, 0]} />
        <Bar dataKey="quiz2" name="Quiz 2" fill={CHART_COLORS.green} fillOpacity={0.84} isAnimationActive={false} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
function ScorePill({ score }: { score: number }) {
  return <span className={`score-pill ${score < 80 ? 'score-watch' : ''}`}>{score}%</span>;
}
export function AdvisorOverview() {
  const avgScore = Math.round(advisorStudents.reduce((sum, student) => sum + student.scores.midterm, 0) / advisorStudents.length);
  const upcoming = advisorEvents.filter((event) => event.day < 3).slice(0, 3);
  return <>
    <Heading eyebrow="ADVISOR WORKSPACE · MONDAY, OCTOBER 14" title="Good morning. Here’s your cohort." subtitle="A clear read on your courses, students, and the week ahead." action={<span className="sync-pill"><span className="sync-icon"><CheckCircle2 /></span><span><b style={{ display: 'block', color: '#666774', fontSize: 9 }}>Demo roster</b>Updated just now</span></span>} />
    <div className="metrics">
      <AdvisorMetric Icon={Users} label="Students" value={String(advisorStudents.length)} note="Across your roster" color="lav" />
      <AdvisorMetric Icon={BookOpen} label="Course sections" value={String(advisorCourses.length)} note="Fall semester" color="mint" />
      <AdvisorMetric Icon={Activity} label="Midterm average" value={`${avgScore}%`} note="Across all sections" color="blue" />
      <AdvisorMetric Icon={CalendarDays} label="This week" value={`${advisorEvents.length} sessions`} note="Classes and advising" color="peach" />
    </div>
    <div className="section-grid advisor-dashboard-grid">
      <Panel title="Assessment performance" sub="Average score by course · current term" className="wide" action={<Link href="/advisor/students" className="text-button" data-testid="link-performance-roster">View roster <ArrowRight size={12} /></Link>}>
        <PerformanceChart />
      </Panel>
      <Panel title="Your course sections" sub="A quick read of this semester" action={<Link href="/advisor/courses" className="text-button" data-testid="link-advisor-all-courses">All courses <ArrowRight size={12} /></Link>}>
        {advisorCourses.map((course) => {
          const data = assessmentChartData.find((item) => item.course === course.code);
          return <Link href="/advisor/courses" className="advisor-course-row" key={course.id} data-testid={`row-advisor-course-${course.id}`}>
            <span className={`course-square ${course.color}`}><BookOpen /></span><span className="row-main"><span className="row-title">{course.code} · {course.name}</span><span className="row-sub">{course.students} students · Section {course.section}</span></span><ScorePill score={data?.midterm ?? 0} />
          </Link>;
        })}
      </Panel>
      <Panel title="Next on your calendar" sub="A few moments coming up" action={<Link href="/advisor/schedule" className="text-button" data-testid="link-advisor-full-schedule">Full schedule <ArrowRight size={12} /></Link>}>
        {upcoming.map((event) => {
          const course = advisorCourses.find((item) => item.id === event.courseId)!;
          return <div className="advisor-event-row" key={event.id} data-testid={`overview-event-${event.id}`}><span className={`event-time-mark ${course.color}`}><Clock3 /></span><div className="row-main"><div className="row-title">{course.code} · {event.kind}</div><div className="row-sub">{dayNames[event.day]} · {fmtTime(event.start)}</div></div></div>;
        })}
        <Link href="/advisor/students" className="advisor-quick-link" data-testid="link-advisor-students-quick"><span><Users /> Browse student roster</span><ArrowRight /></Link>
      </Panel>
    </div>
  </>;
}

export function AdvisorCourses() {
  const [search, setSearch] = useState('');
  const visible = advisorCourses.filter((course) => `${course.code} ${course.name} ${course.instructor}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <Heading eyebrow="TEACHING · FALL SEMESTER" title="Your courses" subtitle="All of your sections, student counts, and assessment averages." />
    <div className="control-row"><div className="advisor-search"><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search courses or instructors" aria-label="Search advisor courses" data-testid="input-advisor-course-search" /></div><span className="panel-sub">{visible.length} sections</span></div>
    <div className="advisor-course-grid">{visible.length ? visible.map((course) => {
      const data = assessmentChartData.find((item) => item.course === course.code)!;
      const roster = advisorStudents.filter((student) => student.courseIds.includes(course.id));
      return <article className="advisor-course-card" key={course.id} data-testid={`card-advisor-course-${course.id}`}>
        <div className={`advisor-course-band ${course.color}`}><span>{course.code}</span><span>SECTION {course.section}</span></div>
        <div className="advisor-course-body"><h2>{course.name}</h2><p>{course.instructor}</p>
          <div className="advisor-course-details"><span><Users />{roster.length} students</span><span><CalendarDays />{course.room}</span></div>
          <div className="mini-scores"><div><span>Midterm</span><b>{data.midterm}%</b></div><div><span>Quiz 1</span><b>{data.quiz1}%</b></div><div><span>Quiz 2</span><b>{data.quiz2}%</b></div></div>
          <div className="course-roster-preview">{roster.slice(0, 3).map((student) => <span className="roster-avatar" title={student.name} key={student.id}>{student.name.split(' ').map((part) => part[0]).join('')}</span>)}<span className="roster-caption">Section roster</span></div>
        </div>
      </article>;
    }) : <div className="panel empty-state"><BookOpen /><strong>No matching sections</strong>Try a different course or instructor.</div>}</div>
  </>;
}

export function AdvisorStudents() {
  const [query, setQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const visible = useMemo(() => advisorStudents.filter((student) => {
    const matchesQuery = `${student.name} ${student.email}`.toLowerCase().includes(query.trim().toLowerCase());
    return matchesQuery && (courseFilter === 'all' || student.courseIds.includes(courseFilter));
  }), [query, courseFilter]);
  return <>
    <Heading eyebrow="STUDENT SUCCESS · CURRENT TERM" title="Student roster" subtitle="Keep a pulse on assessment performance across your advisees." action={<span className="pill"><Users size={12} style={{ marginRight: 5 }} />{visible.length} of {advisorStudents.length} students</span>} />
    <div className="control-row"><div className="advisor-search roster-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by student name or email" aria-label="Search students" data-testid="input-advisor-student-search" /></div><select className="control-select" value={courseFilter} onChange={(event) => setCourseFilter(event.target.value)} aria-label="Filter students by course" data-testid="select-advisor-student-course"><option value="all">All courses</option>{advisorCourses.map((course) => <option value={course.id} key={course.id}>{course.code}</option>)}</select></div>
    <Panel title="Assessment snapshot" sub="Scores shown are demo data for this term">
      {visible.length ? <div className="roster-table-wrap"><table className="roster-table"><thead><tr><th>Student</th><th>Year</th><th>Courses</th><th>Midterm</th><th>Quiz 1</th><th>Quiz 2</th><th>Trend</th></tr></thead><tbody>{visible.map((student) => {
        const courseText = student.courseIds.map((id) => advisorCourses.find((course) => course.id === id)?.code).filter(Boolean).join(', ');
        const delta = student.scores.quiz2 - student.scores.midterm;
        return <tr key={student.id} data-testid={`row-advisor-student-${student.id}`}><td><div className="student-identity"><span className="student-initials">{student.name.split(' ').map((part) => part[0]).join('')}</span><span><b>{student.name}</b><small>{student.email}</small></span></div></td><td>{student.year}</td><td className="student-courses">{courseText}</td><td><ScorePill score={student.scores.midterm} /></td><td><ScorePill score={student.scores.quiz1} /></td><td><ScorePill score={student.scores.quiz2} /></td><td><span className={`trend-label ${delta >= 0 ? 'trend-up' : 'trend-down'}`}>{delta >= 0 ? '+' : ''}{delta} pts</span></td></tr>;
      })}</tbody></table></div> : <div className="empty-state"><Users /><strong>No students found</strong>Adjust your search or course filter.</div>}
    </Panel>
    <div className="advisor-roster-note"><GraduationCap /><span>Performance is a conversation starter, not a complete picture of a student’s progress.</span></div>
  </>;
}

export function AdvisorSchedule() {
  const [selectedDay, setSelectedDay] = useState(0);
  const [view, setView] = useState<'week' | 'agenda'>('week');
  const days = [0, 1, 2, 3, 4];
  return <>
    <Heading eyebrow="WEEK OF OCTOBER 14" title="Your schedule" subtitle="Teaching, advising, and a little breathing room in between." action={<div className="schedule-view-toggle"><button className={view === 'week' ? 'active' : ''} onClick={() => setView('week')} data-testid="button-advisor-week-view">Week</button><button className={view === 'agenda' ? 'active' : ''} onClick={() => setView('agenda')} data-testid="button-advisor-agenda-view">Agenda</button></div>} />
    <div className="advisor-schedule-summary"><span><CalendarDays />October 14 – 18, 2024</span><span>{advisorEvents.length} scheduled sessions</span></div>
    {view === 'week' ? <div className="advisor-week-grid">
      {days.map((day) => <section className={`advisor-day ${selectedDay === day ? 'day-selected' : ''}`} key={day} data-testid={`advisor-day-${day}`}>
        <button className="advisor-day-head" onClick={() => setSelectedDay(day)} aria-pressed={selectedDay === day} data-testid={`button-select-day-${day}`}><span>{dayNames[day].slice(0, 3).toUpperCase()}</span><b>{14 + day}</b></button>
        <div className="advisor-day-events">{advisorEvents.filter((event) => event.day === day).map((event) => {
          const course = advisorCourses.find((item) => item.id === event.courseId)!;
          return <article className={`advisor-schedule-event ${course.color}`} key={event.id} data-testid={`schedule-event-${event.id}`}><span className="schedule-event-time">{fmtTime(event.start)} – {fmtTime(event.end)}</span><b>{course.code}</b><span>{event.kind}</span><small>{event.room}</small></article>;
        })}{advisorEvents.every((event) => event.day !== day) && <div className="schedule-open-day"><span />Open day</div>}</div>
      </section>)}
    </div> : <Panel title={`${dayNames[selectedDay]}, October ${14 + selectedDay}`} sub="Select a day above to view its sessions" action={<select className="control-select" value={selectedDay} aria-label="Choose schedule day" onChange={(event) => setSelectedDay(Number(event.target.value))} data-testid="select-advisor-agenda-day">{days.map((day) => <option key={day} value={day}>{dayNames[day]}</option>)}</select>}>
      {advisorEvents.filter((event) => event.day === selectedDay).map((event) => {
        const course = advisorCourses.find((item) => item.id === event.courseId)!;
        return <div className="agenda-item" key={event.id} data-testid={`agenda-event-${event.id}`}><div className="agenda-time">{fmtTime(event.start)}<small>{fmtTime(event.end)}</small></div><span className={`agenda-color ${course.color}`} /><div className="row-main"><div className="row-title">{course.code} · {event.kind}</div><div className="row-sub">{course.name} · {event.room}</div></div></div>;
      })}
    </Panel>}
    <div className="advisor-schedule-bottom"><Panel title="Your week at a glance" sub="A steady mix of teaching and student support"><div className="week-overview"><div><b>4</b><span>course sections</span></div><div><b>3</b><span>office-hour blocks</span></div><div><b>1</b><span>advising meeting</span></div></div></Panel><Panel title="Need to check in?" sub="Keep your students close to the conversation"><Link className="action-button" href="/advisor/students" data-testid="link-advisor-roster-from-schedule">Open student roster <ArrowRight /></Link></Panel></div>
  </>;
}
