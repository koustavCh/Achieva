import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import LoginPage, { clearDemoSession, readDemoSession, type DemoSession } from '@/pages/login';
import { AdvisorCourses, AdvisorOverview, AdvisorSchedule, AdvisorStudents } from '@/pages/advisor';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, Bell, BookOpen, CalendarDays,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3,
  Ellipsis, Flame, LayoutDashboard, ListChecks, LogOut, Menu, MoreHorizontal,
  Search, Settings as SettingsIcon, Sparkles, Target, TrendingUp, Users, X,
} from 'lucide-react';
import './achieva.css';

type Course = { slug: string; code: string; name: string; progress: number; color: string; instructor: string; room: string; next: string; grade: string };
type Task = { id: number; course: string; name: string; due: string; priority: 'high' | 'med' | 'low'; done: boolean };
const courses: Course[] = [
  { slug: 'cs-301', code: 'CS 301', name: 'Algorithms', progress: 78, color: 'purple', instructor: 'Dr. Lena Ortiz', room: 'Science Hall 204', next: 'Graph Algorithms Problem Set', grade: 'A−' },
  { slug: 'bio-115', code: 'BIO 115', name: 'Cell Signaling', progress: 64, color: 'green', instructor: 'Prof. Imani Brooks', room: 'Life Sciences 110', next: 'Cell Signaling Quiz', grade: 'B+' },
  { slug: 'math-240', code: 'MATH 240', name: 'Linear Algebra', progress: 55, color: 'pink', instructor: 'Dr. Nathan Chen', room: 'Morrison 318', next: 'Eigenvalues Practice', grade: 'B' },
  { slug: 'econ-202', code: 'ECON 202', name: 'Microeconomics', progress: 83, color: 'gold', instructor: 'Prof. Elise Laurent', room: 'West Hall 102', next: 'Market Structures Slides', grade: 'A' },
];
const initialTasks: Task[] = [
  { id: 1, course: 'CS 301', name: 'Graph Algorithms Problem Set', due: 'Today, 11:59 PM', priority: 'high', done: false },
  { id: 2, course: 'BIO 115', name: 'Cell Signaling Quiz', due: 'Tomorrow, 9:00 AM', priority: 'high', done: false },
  { id: 3, course: 'MATH 240', name: 'Eigenvalues Practice', due: 'Wed, 5:00 PM', priority: 'med', done: false },
  { id: 4, course: 'ECON 202', name: 'Market Structures Slides', due: 'Fri, 2:00 PM', priority: 'med', done: false },
  { id: 5, course: 'CS 301', name: 'Dynamic Programming Reading', due: 'Friday, 11:59 PM', priority: 'low', done: false },
];
const navGroups = [
  { label: 'WORKSPACE', items: [
    { label: 'Overview', href: '/', Icon: LayoutDashboard },
    { label: 'Workload', href: '/workload', Icon: Sparkles },
    { label: 'Risk signals', href: '/risk-signals', Icon: Activity },
    { label: 'Cohorts', href: '/cohorts', Icon: Users },
    { label: 'Alerts', href: '/alerts', Icon: Bell, badge: '3' },
  ] },
  { label: 'ACADEMIC', items: [
    { label: 'Schedule', href: '/schedule', Icon: CalendarDays },
    { label: 'Courses', href: '/courses', Icon: BookOpen },
  ] },
];
const advisorNavGroups = [
  { label: 'ADVISOR SPACE', items: [
    { label: 'Overview', href: '/advisor', Icon: LayoutDashboard, badge: undefined },
    { label: 'Schedule', href: '/advisor/schedule', Icon: CalendarDays, badge: undefined },
    { label: 'Courses', href: '/advisor/courses', Icon: BookOpen, badge: undefined },
    { label: 'Students', href: '/advisor/students', Icon: Users, badge: undefined },
  ] },
];
const queryClient = new QueryClient();

function AppShell({ children, notify, session, onSignOut }: { children: ReactNode; notify: (message: string) => void; session: DemoSession; onSignOut: () => void }) {
  const [location, setLocation] = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [courseFilter, setCourseFilter] = useState('All courses');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const filteredSearch = useMemo(() => {
    const all = [...courses.map((c) => ({ label: `${c.code} · ${c.name}`, href: `/courses/${c.slug}` })), ...initialTasks.map((t) => ({ label: t.name, href: '/schedule' }))];
    return all.filter((item) => item.label.toLowerCase().includes(search.toLowerCase())).slice(0, 5);
  }, [search]);
  const active = location === '/' ? '/' : location.startsWith('/courses/') ? '/courses' : location;
  const activeGroups = session.role === 'advisor' ? advisorNavGroups : navGroups;
  const navigate = (href: string) => { setLocation(href); setDrawer(false); setSearchOpen(false); };
  return <div className="app-shell">
    <aside className={`sidebar ${drawer ? 'open' : ''}`}>
      <Link href={session.role === 'advisor' ? '/advisor' : '/'} className="brand" data-testid="link-brand" onClick={() => setDrawer(false)}>
        <span className="brand-mark"><Activity /></span><span>Achieva</span>
      </Link>
      {activeGroups.map((group) => <div className="side-section" key={group.label}>
        <div className="nav-label">{group.label}</div>
        <nav className="nav-list" aria-label={group.label.toLowerCase()}>
          {group.items.map(({ label, href, Icon, badge }) => <Link key={href} href={href} className={`nav-link ${active === href ? 'active' : ''}`} data-testid={`nav-${label.toLowerCase().replaceAll(' ', '-')}`} onClick={() => setDrawer(false)}>
            <Icon /><span>{label}</span>{badge && <span className="nav-badge">{badge}</span>}
          </Link>)}
        </nav>
      </div>)}
      {session.role === 'student' && <div className="goal-card" data-testid="card-academic-goal">
        <div className="goal-head"><span className="goal-icon"><Target size={12} /></span><div><div className="goal-title">A+ goal</div><div className="goal-sub">4 courses on track</div></div></div>
        <div className="goal-number">92% <span style={{ fontWeight: 400, color: '#999' }}>of this week’s plan</span></div><div className="goal-meter"><i /></div>
      </div>}
      <div className="sidebar-bottom">
        {session.role === 'student' && <Link href="/settings" className={`nav-link ${active === '/settings' ? 'active' : ''}`} data-testid="nav-settings" onClick={() => setDrawer(false)}><SettingsIcon /><span>Settings</span></Link>}
        <div className="profile"><span className="avatar">{session.role === 'student' ? 'MP' : session.username.slice(0, 2).toUpperCase()}</span><div><div className="profile-name">{session.role === 'student' ? 'Maya Patel' : session.username}</div><div className="profile-course">{session.role === 'student' ? 'Computer Science' : 'Advisor account'}</div></div>
          <button className="profile-more" aria-label="Open profile menu" data-testid="button-profile-menu" onClick={() => setProfileOpen((v) => !v)}><MoreHorizontal size={16} /></button>
        </div>
      </div>
    </aside>
    <header className="topbar">
      <button className="icon-button mobile-menu" aria-label="Open navigation" data-testid="button-mobile-menu" onClick={() => setDrawer((v) => !v)}><Menu /></button>
      {session.role === 'student' ? <div className="search-wrap" style={{ position: 'relative' }}>
        <Search /><input value={search} onChange={(e) => { setSearch(e.target.value); setSearchOpen(true); }} onFocus={() => search && setSearchOpen(true)} onKeyDown={(e) => { if (e.key === 'Enter' && filteredSearch[0]) navigate(filteredSearch[0].href); if (e.key === 'Escape') setSearchOpen(false); }} placeholder="Search tasks, courses..." aria-label="Search tasks and courses" data-testid="input-global-search" />
        {searchOpen && search && <div className="search-results" data-testid="search-results">{filteredSearch.length ? filteredSearch.map((item) => <button key={item.label} className="search-result" data-testid={`search-result-${item.href.split('/').pop()}`} onClick={() => { navigate(item.href); setSearch(''); }}>{item.label}</button>) : <div className="search-result">No matches found</div>}</div>}
      </div> : <div className="advisor-top-label"><span className="advisor-top-dot" />Advisor workspace <span>·</span> Fall semester</div>}
      <div className="top-actions">
        {session.role === 'student' && <select className="select-small" aria-label="Course scope" value={courseFilter} onChange={(e) => { setCourseFilter(e.target.value); notify(`Showing ${e.target.value.toLowerCase()}`); }} data-testid="select-course-filter">
          <option>All courses</option>{courses.map((course) => <option key={course.code}>{course.code}</option>)}
        </select>}
        <button className="icon-button" aria-label={session.role === 'advisor' ? 'View students' : 'View alerts'} data-testid="button-top-alerts" onClick={() => navigate(session.role === 'advisor' ? '/advisor/students' : '/alerts')}>{session.role === 'advisor' ? <Users /> : <Bell />}{session.role === 'student' && <i className="alert-dot" />}</button>
        <button className="avatar" aria-label="Open account menu" data-testid="button-avatar-menu" onClick={() => setProfileOpen((v) => !v)}>{session.role === 'student' ? 'MP' : session.username.slice(0, 2).toUpperCase()}</button>
      </div>
      {profileOpen && <div className="profile-menu" data-testid="profile-menu">
        <div className="menu-item" style={{ fontWeight: 700, color: '#343544' }}>{session.role === 'student' ? 'Maya Patel' : session.username} <span style={{ fontWeight: 400, color: '#92929e' }}>· {session.role === 'student' ? 'Student' : 'Advisor'}</span></div>
        <button className="menu-item" data-testid="menu-switch-role" onClick={() => { setProfileOpen(false); navigate('/login'); }}>Switch role</button>
        {session.role === 'student' && <button className="menu-item" data-testid="menu-settings" onClick={() => { setProfileOpen(false); navigate('/settings'); }}>Account preferences</button>}
        <button className="menu-item" data-testid="menu-help" onClick={() => { setProfileOpen(false); notify('Help center is ready for you.'); }}>Help & support</button>
        <button className="menu-item" data-testid="menu-signout" onClick={() => { setProfileOpen(false); onSignOut(); }}><LogOut size={12} style={{ verticalAlign: 'middle', marginRight: 6 }} />Sign out</button>
      </div>}
    </header>
    {drawer && <button aria-label="Close navigation" className="drawer-scrim" onClick={() => setDrawer(false)} />}
    <main className="content" onClick={() => searchOpen && setSearchOpen(false)}>{children}</main>
  </div>;
}

function Heading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="subhead">{subtitle}</p></div>{action}</div>;
}
function Metric({ Icon, label, value, note, color }: { Icon: typeof Activity; label: string; value: string; note: string; color: string }) {
  return <div className="metric" data-testid={`metric-${label.toLowerCase().replaceAll(' ', '-')}`}><span className={`metric-icon ${color}`}><Icon /></span><div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-note">{note}</div></div></div>;
}
function Panel({ title, sub, action, className = '', children }: { title: string; sub?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`panel ${className}`}><div className="panel-title"><div><h2>{title}</h2>{sub && <div className="panel-sub">{sub}</div>}</div>{action && <div className="title-actions">{action}</div>}</div>{children}</section>;
}

const weekDays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const events = [
  { day: 0, top: 22, code: 'CS 301', label: 'Lecture', time: '9:00 AM', color: 'purple', h: 42 },
  { day: 1, top: 61, code: 'MATH 240', label: 'Study block', time: '11:30 AM', color: 'pink', h: 44 },
  { day: 2, top: 67, code: 'BIO 115', label: 'Lab', time: '1:00 PM', color: 'green', h: 59 },
  { day: 3, top: 91, code: 'ECON 202', label: 'Review', time: '3:00 PM', color: 'gold', h: 43 },
  { day: 4, top: 74, code: 'CS 301', label: 'Office hours', time: '2:00 PM', color: 'purple', h: 40 },
  { day: 6, top: 127, code: 'BIO 115', label: 'Quiz prep', time: '5:00 PM', color: 'green', h: 39 },
];
function WeekCalendar({ expanded = false, offset = 0, onEvent }: { expanded?: boolean; offset?: number; onEvent: (message: string) => void }) {
  const dates = weekDays.map((_, i) => 14 + i + offset * 7);
  return <div className={expanded ? 'schedule-large' : ''}><div className="calendar">
    <div className="time-col"><span></span><span>9 AM</span><span>12 PM</span><span>3 PM</span><span>6 PM</span></div>
    {weekDays.map((day, i) => <div className="day-column" key={day}>
      <div className={`day-head ${i === 0 && offset === 0 ? 'today' : ''}`}>{day}<strong>{dates[i]}</strong></div>
      <div className="day-body">{events.filter((ev) => ev.day === i).map((ev, n) => <button key={`${ev.code}-${n}`} className={`event ${ev.color}`} style={{ top: `${expanded ? ev.top * 1.55 : ev.top}px`, height: expanded ? `${ev.h * 1.15}px` : `${ev.h}px` }} onClick={() => onEvent(`${ev.code} ${ev.label} · ${ev.time}`)} data-testid={`calendar-event-${i}-${n}`}><strong>{ev.code}</strong>{ev.label}<span>{ev.time}</span></button>)}</div>
    </div>)}
  </div></div>;
}
function TaskList({ tasks, toggleTask }: { tasks: Task[]; toggleTask: (id: number) => void }) {
  return <div className="task-list">{tasks.map((task) => <div className="task-row" key={task.id} data-testid={`task-row-${task.id}`}>
    <input className="task-check" type="checkbox" checked={task.done} onChange={() => toggleTask(task.id)} aria-label={`Mark ${task.name} ${task.done ? 'incomplete' : 'complete'}`} data-testid={`checkbox-task-${task.id}`} />
    <div className="task-info"><div className="task-course"><i className="course-dot" />{task.course}</div><div className="task-name" style={{ textDecoration: task.done ? 'line-through' : 'none', color: task.done ? '#a3a3ae' : undefined }}>{task.name}</div><div className="task-due"><Clock3 />{task.done ? 'Completed' : task.due}</div></div><i className={`task-priority ${task.priority === 'med' ? 'med' : task.priority === 'low' ? 'low' : ''}`} />
  </div>)}</div>;
}
function Overview({ tasks, toggleTask, notify }: { tasks: Task[]; toggleTask: (id: number) => void; notify: (s: string) => void }) {
  const [week, setWeek] = useState(0);
  return <>
    <Heading eyebrow="MONDAY, OCTOBER 14" title="Good morning, Maya." subtitle="Your week is busy, but balanced. Here’s where to focus today." action={<div className="sync-pill"><span className="sync-icon"><Check /></span><span><b style={{ display: 'block', color: '#666774', fontSize: 9 }}>Canvas synced</b>12 minutes ago</span><button className="round-button" aria-label="Refresh sync" data-testid="button-refresh-sync" onClick={() => notify('Your courses are up to date.')}><ArrowRight /></button></div>} />
    <div className="metrics">
      <Metric Icon={TrendingUp} label="Grade average" value="92.5%" note="+1.8% this month" color="lav" />
      <Metric Icon={CheckCircle2} label="Tasks completed" value={`${tasks.filter((t) => t.done).length + 18} / 24`} note="2 need attention" color="mint" />
      <Metric Icon={Clock3} label="Study time" value="16.5h" note="Across 4 courses" color="blue" />
      <Metric Icon={Activity} label="Burnout score" value="38 / 100" note="Healthy range" color="peach" />
    </div>
    <div className="grid-main">
      <Panel title="Your week" sub={`October ${14 + week * 7} – ${20 + week * 7}`} className="week-panel" action={<><button className="text-button" data-testid="button-calendar-today" onClick={() => setWeek(0)}>Today</button><button className="round-button" aria-label="Next week" data-testid="button-calendar-next" onClick={() => setWeek((v) => v + 1)}><ChevronRight /></button></>}>
        <WeekCalendar offset={week} onEvent={notify} />
      </Panel>
      <Panel title="Coming up" sub={`${tasks.filter((t) => !t.done).length} open tasks`} className="tasks-panel" action={<button className="round-button" aria-label="Task list options" data-testid="button-task-options" onClick={() => notify('Tasks are sorted by what’s due next.')}><Ellipsis /></button>}>
        <TaskList tasks={tasks} toggleTask={toggleTask} />
        <Link href="/schedule" className="text-button" data-testid="link-all-tasks">View all tasks <ArrowRight size={11} style={{ verticalAlign: 'middle' }} /></Link>
      </Panel>
    </div>
    <div className="section-grid" style={{ marginTop: 11 }}>
      <Panel title="Your courses" sub="A quick look at your semester" action={<Link href="/courses" className="text-button" data-testid="link-all-courses">All courses <ArrowRight size={11} /></Link>}>
        <CourseMiniGrid />
      </Panel>
      <Panel title="A small win" sub="Keep your momentum going">
        <div style={{ background: '#f7f4ff', borderRadius: 9, padding: 14, display: 'flex', gap: 11, alignItems: 'flex-start' }}><span className="metric-icon lav"><Flame /></span><div><div style={{ fontSize: 11, fontWeight: 700 }}>You’ve studied 3 days in a row.</div><div style={{ fontSize: 9, color: '#858593', lineHeight: 1.5, marginTop: 5 }}>A short focused session today keeps your streak alive. You’re doing better than you think.</div><button className="text-button" style={{ paddingLeft: 0, marginTop: 5 }} onClick={() => notify('Nice work, Maya. Keep your streak going!')} data-testid="button-streak">See your streak <ArrowRight size={11} /></button></div></div>
      </Panel>
    </div>
  </>;
}
function CourseMiniGrid() {
  return <div className="course-grid" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>{courses.slice(0, 4).map((c) => <Link href={`/courses/${c.slug}`} key={c.slug} className="course-card" data-testid={`card-course-${c.slug}`}>
    <div className="course-top"><span className="course-code">{c.code}</span><ChevronRight size={13} color="#aaa" /></div><div className="course-name" style={{ fontSize: 11, marginTop: 9 }}>{c.name}</div><div className="course-meta">{c.grade} current grade</div><div className="progress-track"><i style={{ width: `${c.progress}%` }} /></div><div className="course-foot"><span>Course progress</span><b>{c.progress}%</b></div>
  </Link>)}</div>;
}
function CoursesPage({ notify }: { notify: (s: string) => void }) {
  const [filter, setFilter] = useState('All courses');
  const [query, setQuery] = useState('');
  const visible = courses.filter((c) => (filter === 'All courses' || (filter === 'On track' ? c.progress > 60 : c.progress <= 60)) && `${c.code} ${c.name}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <Heading eyebrow="ACADEMIC" title="Your courses" subtitle="Everything you’re learning, all in one place." action={<button className="action-button secondary" onClick={() => notify('Your course list is synced with Canvas.')} data-testid="button-sync-courses"><CheckCircle2 /> Synced</button>} />
    <div className="control-row"><input className="control-input" placeholder="Find a course..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a course" data-testid="input-course-search" /><select className="control-select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter courses" data-testid="select-course-status"><option>All courses</option><option>On track</option><option>Needs attention</option></select><span className="panel-sub">{visible.length} courses this semester</span></div>
    {visible.length ? <div className="course-grid">{visible.map((c) => <Link key={c.slug} href={`/courses/${c.slug}`} className="course-card" data-testid={`card-course-${c.slug}`}>
      <div className="course-top"><span className="course-code">{c.code}</span><span className="pill">{c.progress > 60 ? 'On track' : 'Keep an eye on it'}</span></div><div className="course-name">{c.name}</div><div className="course-meta">{c.instructor}</div><div className="progress-track"><i style={{ width: `${c.progress}%` }} /></div><div className="course-foot"><span>{c.progress}% course progress</span><b>Grade {c.grade}</b></div><div className="row-sub" style={{ marginTop: 14 }}>Next up · {c.next}</div>
    </Link>)}</div> : <div className="panel empty-state"><BookOpen /><strong>No courses match that search</strong>Try a different course name or filter.</div>}
  </>;
}
function CourseDetail({ tasks, notify }: { tasks: Task[]; notify: (s: string) => void }) {
  const params = useLocation()[0].split('/').pop();
  const course = courses.find((c) => c.slug === params) ?? courses[0];
  const courseTasks = tasks.filter((t) => t.course === course.code);
  return <>
    <Link href="/courses" className="text-button" style={{ paddingLeft: 0 }} data-testid="link-back-courses"><ArrowLeft size={12} style={{ verticalAlign: 'middle' }} /> All courses</Link>
    <Heading eyebrow={`${course.code} · FALL SEMESTER`} title={course.name} subtitle={`${course.instructor} · ${course.room}`} action={<button className="action-button secondary" onClick={() => notify(`${course.code} added to your favorites.`)} data-testid="button-favorite-course">☆ Save course</button>} />
    <div className="metrics"><Metric Icon={TrendingUp} label="Current grade" value={course.grade} note="Looking strong" color="lav" /><Metric Icon={Activity} label="Course progress" value={`${course.progress}%`} note="Semester complete" color="mint" /><Metric Icon={ListChecks} label="Upcoming work" value={`${courseTasks.filter(t => !t.done).length} tasks`} note="Next 7 days" color="blue" /><Metric Icon={Clock3} label="Study time" value="4.5h" note="This week" color="peach" /></div>
    <div className="section-grid">
      <Panel title="Course pulse" sub="Progress over the last few weeks"><div style={{ padding: '16px 4px 5px' }}><div className="week-bar">{[38, 56, 48, 69, 78, course.progress].map((v, i) => <div className={`bar-unit ${i === 5 ? 'current' : ''}`} key={i}><span className="bar-hours">{v}%</span><div className="bar-track"><i className="bar-fill" style={{ height: `${v}%` }} /></div><span className="bar-label">{['Sep 9', 'Sep 16', 'Sep 23', 'Sep 30', 'Oct 7', 'Now'][i]}</span></div>)}</div></div></Panel>
      <Panel title="Up next" sub="Keep your next step in sight">{courseTasks.length ? courseTasks.map((t) => <div className="list-row" key={t.id}><span className="status-mark" style={{ background: '#f0edff', color: '#765de4' }}><Clock3 /></span><div className="row-main"><div className="row-title">{t.name}</div><div className="row-sub">{t.due}</div></div><span className="pill">{t.done ? 'Done' : 'To do'}</span></div>) : <div className="empty-state">All caught up for now.</div>}</Panel>
      <Panel title="A note from your course" sub="Your weekly check-in"><div style={{ fontFamily: 'Fraunces', fontSize: 16, lineHeight: 1.4, color: '#4b4763', padding: '10px 2px' }}>“Consistency beats cramming. You’re building a rhythm that will carry you through finals.”</div><div className="row-sub">Course team · Monday</div></Panel>
      <Panel title="Course details"><div className="settings-row"><div><div className="row-title">Instructor</div><div className="row-sub">{course.instructor}</div></div><CircleHelp size={15} color="#9696a1" /></div><div className="settings-row"><div><div className="row-title">Classroom</div><div className="row-sub">{course.room}</div></div><CalendarDays size={15} color="#9696a1" /></div><button className="text-button" style={{ paddingLeft: 0 }} onClick={() => notify('Course resources opened in your learning portal.')} data-testid="button-course-resources">Open course resources <ArrowRight size={11} /></button></Panel>
    </div>
  </>;
}
function WorkloadPage({ notify }: { notify: (s: string) => void }) {
  const [period, setPeriod] = useState('This week');
  const [selected, setSelected] = useState('All courses');
  const heights = period === 'This week' ? [44, 72, 56, 88, 63, 31, 20] : [62, 50, 78, 46, 71, 40, 26];
  return <>
    <Heading eyebrow="YOUR RHYTHM" title="Study workload" subtitle="A little structure goes a long way. Find a pace that feels doable." action={<select className="control-select" value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="select-workload-period"><option>This week</option><option>Last week</option></select>} />
    <div className="metrics"><Metric Icon={Clock3} label="Study hours" value="16.5h" note="2.5h above your goal" color="lav" /><Metric Icon={Target} label="Weekly target" value="14h" note="You’re making room" color="mint" /><Metric Icon={Flame} label="Study streak" value="3 days" note="One session today to keep it" color="peach" /><Metric Icon={Activity} label="Balance score" value="82 / 100" note="A steady week" color="blue" /></div>
    <div className="section-grid"><Panel title="Your study hours" sub={`${period} · 16.5 hours total`} className="wide" action={<select className="control-select" value={selected} onChange={(e) => setSelected(e.target.value)} data-testid="select-workload-course"><option>All courses</option>{courses.map(c => <option key={c.code}>{c.code}</option>)}</select>}>
      <div className="week-bar" style={{ height: 210 }}>{heights.map((v, i) => <div className={`bar-unit ${i === 0 ? 'current' : ''}`} key={i}><span className="bar-hours">{(v * .12).toFixed(1)}h</span><div className="bar-track"><i className="bar-fill" style={{ height: `${selected === 'All courses' ? v : Math.max(18, v - i * 3)}%` }} /></div><span className="bar-label">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</span></div>)}</div>
    </Panel><Panel title="A more balanced week" sub="Your study time by course">{courses.map((c, i) => <div className="list-row" key={c.code}><span className={`metric-icon ${['lav','mint','blue','peach'][i]}`}><BookOpen /></span><div className="row-main"><div className="row-title">{c.code} · {c.name}</div><div className="progress-track" style={{ margin: '7px 0 0' }}><i style={{ width: `${[82,59,72,45][i]}%` }} /></div></div><span className="row-right">{[5.2,4.1,3.8,3.4][i]}h</span></div>)}</Panel>
    <Panel title="Plan a study block" sub="Add a focused 45-minute session"><div className="control-row"><select className="control-select" data-testid="select-plan-course">{courses.map(c => <option key={c.code}>{c.code} · {c.name}</option>)}</select><select className="control-select" data-testid="select-plan-day"><option>Today</option><option>Tomorrow</option><option>Wednesday</option><option>Thursday</option></select></div><button className="action-button" onClick={() => notify('Study block added to your schedule.')} data-testid="button-add-study-block"><CalendarDays /> Add study block</button></Panel></div>
  </>;
}
function RiskPage({ notify }: { notify: (s: string) => void }) {
  const concerns = [
    { course: courses[2], title: 'A few practice problems are piling up', detail: 'You have 2 assignments due this week, and your recent study time is a little lower than usual.', mark: 'A gentle nudge' },
    { course: courses[1], title: 'Quiz coming up tomorrow', detail: 'A quick review session could make tomorrow feel much easier.', mark: 'Coming up soon' },
    { course: courses[0], title: 'You’re in a good rhythm', detail: 'Your progress is steady and your next deadline is still a few days away.', mark: 'On track' },
  ];
  return <>
    <Heading eyebrow="A LITTLE HEADS-UP" title="Course check-in" subtitle="These are gentle nudges to help you spot where a small step might help." action={<span className="pill"><CheckCircle2 size={12} style={{ marginRight: 4 }} />Nothing urgent</span>} />
    <div className="metrics"><Metric Icon={CheckCircle2} label="Courses on track" value="3 of 4" note="You’ve got this" color="mint" /><Metric Icon={ArrowDownRight} label="Needs a look" value="1 course" note="A small nudge, not a red flag" color="peach" /><Metric Icon={Target} label="Your momentum" value="Steady" note="Progress is moving forward" color="lav" /><Metric Icon={Clock3} label="Next deadline" value="Tomorrow" note="BIO 115 quiz" color="blue" /></div>
    <Panel title="What might need your attention?" sub="Suggestions based on your assignments and recent study patterns">{concerns.map((item) => <div className="risk-row" key={item.course.code}><span className="status-mark" style={item.mark === 'On track' ? { background: '#eaf7f2', color: '#59a88e' } : undefined}>{item.mark === 'On track' ? <Check /> : <Activity />}</span><div className="row-main"><div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}><span className="row-title">{item.course.code} · {item.course.name}</span><span className="pill">{item.mark}</span></div><div className="row-title" style={{ marginTop: 6, fontWeight: 600 }}>{item.title}</div><div className="row-sub" style={{ lineHeight: 1.5 }}>{item.detail}</div></div><button className="action-button secondary" onClick={() => notify(`A study plan for ${item.course.code} is ready.`)} data-testid={`button-plan-${item.course.slug}`}>Make a plan</button></div>)}</Panel>
    <div style={{ marginTop: 11 }}><Panel title="How we think about this" sub="A note about your privacy"><p style={{ fontSize: 10, color: '#858593', lineHeight: 1.65, maxWidth: 700, margin: '4px 0' }}>Achieva looks at your course progress and upcoming deadlines to offer helpful reminders. These signals are here for you alone — they’re not grades, predictions, or a judgment of your ability.</p></Panel></div>
  </>;
}
function CohortsPage({ notify }: { notify: (s: string) => void }) {
  const [query, setQuery] = useState('');
  const groups = [
    { title: 'Algorithms study circle', subtitle: 'CS 301 · 8 students · Meets Tue, 4:30 PM', initials: 'AS', tone: 'lav' },
    { title: 'Bio buddies', subtitle: 'BIO 115 · 6 students · Meets Wed, 6:00 PM', initials: 'BB', tone: 'mint' },
    { title: 'Math problem hour', subtitle: 'MATH 240 · 5 students · Meets Thu, 3:00 PM', initials: 'MP', tone: 'peach' },
  ].filter((g) => g.title.toLowerCase().includes(query.toLowerCase()));
  return <>
    <Heading eyebrow="LEARN TOGETHER" title="Your study circles" subtitle="A little company can make the hard bits feel lighter." action={<button className="action-button" data-testid="button-find-group" onClick={() => notify('Showing study circles for your courses.')}><Users /> Find a group</button>} />
    <div className="control-row"><input className="control-input" placeholder="Search study circles..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search study circles" data-testid="input-cohort-search" /><select className="control-select" aria-label="Filter by course" data-testid="select-cohort-course"><option>All courses</option>{courses.map(c => <option key={c.code}>{c.code}</option>)}</select></div>
    <div className="section-grid"><Panel title="Groups for your courses" sub={`${groups.length} circles you can join`} className="wide">{groups.length ? groups.map((g) => <div className="cohort-row" key={g.title}><span className={`metric-icon ${g.tone}`} style={{ width: 37, height: 37, borderRadius: 11, fontSize: 10, fontWeight: 700 }}>{g.initials}</span><div className="row-main"><div className="row-title">{g.title}</div><div className="row-sub">{g.subtitle}</div></div><button className="action-button secondary" onClick={() => notify(`You’re in ${g.title}. See you at the next session!`)} data-testid={`button-join-${g.initials.toLowerCase()}`}>Join group</button></div>) : <div className="empty-state">No groups found. Try another search.</div>}</Panel>
      <Panel title="Classmates" sub="People in your learning orbit">{[{ n: 'Ari Kim', d: 'CS 301 · Often studies in the library', i: 'AK' }, { n: 'Jordan Lee', d: 'BIO 115 · Lab partner', i: 'JL' }, { n: 'Sam Rivera', d: 'MATH 240 · Study buddy', i: 'SR' }].map((p) => <div className="cohort-row" key={p.i}><span className="avatar" style={{ width: 30, height: 30, background: '#efedf8', color: '#6c5dc0' }}>{p.i}</span><div className="row-main"><div className="row-title">{p.n}</div><div className="row-sub">{p.d}</div></div><button className="round-button" aria-label={`Message ${p.n}`} data-testid={`button-message-${p.i.toLowerCase()}`} onClick={() => notify(`A message to ${p.n} is ready to start.`)}><ArrowRight /></button></div>)}</Panel>
      <Panel title="Make your next study session count" sub="Keep it simple: bring one question and one goal."><div className="row-sub" style={{ lineHeight: 1.6 }}>Study circles are a low-pressure way to compare notes, work through tricky topics, and keep each other moving.</div><button className="text-button" style={{ paddingLeft: 0, marginTop: 8 }} onClick={() => notify('Study circle tips opened.')} data-testid="button-group-tips">Read study circle tips <ArrowRight size={11} /></button></Panel>
    </div>
  </>;
}
function AlertsPage({ notify }: { notify: (s: string) => void }) {
  const [filter, setFilter] = useState('All');
  const [alerts, setAlerts] = useState([
    { id: 1, title: 'Your BIO 115 quiz is tomorrow', detail: 'Cell Signaling Quiz · Tue, 9:00 AM', time: '12 min ago', unread: true, kind: 'Deadline' },
    { id: 2, title: 'Ari shared a note with your study circle', detail: 'Algorithms study circle · “Graph traversal recap”', time: '1 hr ago', unread: true, kind: 'Study circle' },
    { id: 3, title: 'You’re right on track this week', detail: 'You’ve completed 18 of 24 planned tasks.', time: 'Yesterday', unread: true, kind: 'Progress' },
    { id: 4, title: 'New materials in CS 301', detail: 'Dr. Ortiz added a practice set for next week.', time: 'Yesterday', unread: false, kind: 'Course update' },
  ]);
  const visible = alerts.filter((a) => filter === 'All' || (filter === 'Unread' ? a.unread : !a.unread));
  const markAll = () => { setAlerts((old) => old.map((a) => ({ ...a, unread: false }))); notify('You’re all caught up.'); };
  return <>
    <Heading eyebrow="YOUR INBOX" title="A few things to know" subtitle="Helpful reminders, with the noise turned down." action={<button className="action-button secondary" onClick={markAll} data-testid="button-mark-all-read"><Check /> Mark all read</button>} />
    <div className="control-row">{['All', 'Unread', 'Read'].map((f) => <button key={f} className={`action-button ${filter === f ? '' : 'secondary'}`} onClick={() => setFilter(f)} data-testid={`filter-alerts-${f.toLowerCase()}`}>{f}</button>)}</div>
    <Panel title={`${visible.length} updates`} sub="Recent activity from your courses and study circles">{visible.length ? visible.map((a) => <div className="notification-row" key={a.id} style={{ opacity: a.unread ? 1 : .7 }} data-testid={`notification-${a.id}`}><span className={`metric-icon ${a.kind === 'Deadline' ? 'peach' : a.kind === 'Study circle' ? 'lav' : 'mint'}`}>{a.kind === 'Deadline' ? <Clock3 /> : a.kind === 'Study circle' ? <Users /> : <Sparkles />}</span><div className="row-main"><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><div className="row-title">{a.title}</div>{a.unread && <i className="alert-dot" style={{ position: 'static', flex: 'none' }} />}</div><div className="row-sub">{a.detail}</div><div className="row-sub">{a.time}</div></div><button className="round-button" aria-label={`Mark ${a.title} read`} data-testid={`button-mark-alert-${a.id}`} onClick={() => { setAlerts((old) => old.map((item) => item.id === a.id ? { ...item, unread: !item.unread } : item)); notify(a.unread ? 'Marked as read.' : 'Marked as unread.'); }}>{a.unread ? <Check /> : <Bell />}</button></div>) : <div className="empty-state"><Bell /><strong>All caught up</strong>No updates in this view.</div>}</Panel>
  </>;
}
function SchedulePage({ tasks, toggleTask, notify }: { tasks: Task[]; toggleTask: (id: number) => void; notify: (s: string) => void }) {
  const [week, setWeek] = useState(0);
  const [view, setView] = useState('Week');
  return <>
    <Heading eyebrow="OCTOBER 14 – 20" title="Your schedule" subtitle="Classes, study blocks, and the things you don’t want to forget." action={<button className="action-button" onClick={() => notify('New event form opened. Choose a time in your calendar to add one.')} data-testid="button-add-event">＋ Add event</button>} />
    <Panel title={`October ${14 + week * 7} – ${20 + week * 7}`} sub="A week with room to breathe" action={<><select className="control-select" value={view} onChange={(e) => setView(e.target.value)} data-testid="select-calendar-view"><option>Week</option><option>Agenda</option></select><button className="round-button" aria-label="Previous week" data-testid="button-calendar-previous" onClick={() => setWeek((v) => v - 1)}><ChevronLeft /></button><button className="round-button" aria-label="Next week" data-testid="button-schedule-next" onClick={() => setWeek((v) => v + 1)}><ChevronRight /></button></>}>
      {view === 'Week' ? <div className="schedule-wrap"><WeekCalendar expanded offset={week} onEvent={notify} /></div> : <div>{events.map((ev, i) => <div className="list-row" key={`${ev.code}-${i}`}><span className={`metric-icon ${ev.color === 'purple' ? 'lav' : ev.color === 'green' ? 'mint' : ev.color === 'pink' ? 'peach' : 'blue'}`}><CalendarDays /></span><div className="row-main"><div className="row-title">{weekDays[ev.day]} · {ev.code} {ev.label}</div><div className="row-sub">{ev.time}</div></div><span className="pill">Class</span></div>)}</div>}
    </Panel>
    <div style={{ marginTop: 11 }}><Panel title="Tasks to fit in" sub={`${tasks.filter(t => !t.done).length} still open`} action={<button className="text-button" onClick={() => notify('Your tasks are sorted by due date.')} data-testid="button-sort-tasks">Sort by due date <ChevronDown size={11} /></button>}><TaskList tasks={tasks} toggleTask={toggleTask} /></Panel></div>
  </>;
}
function SettingsPage({ notify }: { notify: (s: string) => void }) {
  const [toggles, setToggles] = useState({ deadlines: true, weekly: true, class: false, privacy: true });
  const toggle = (key: keyof typeof toggles) => setToggles((v) => ({ ...v, [key]: !v[key] }));
  const row = (key: keyof typeof toggles, title: string, sub: string) => <div className="settings-row" key={key}><div><div className="row-title">{title}</div><div className="row-sub">{sub}</div></div><button className={`toggle ${toggles[key] ? 'on' : ''}`} aria-label={`Toggle ${title}`} aria-pressed={toggles[key]} onClick={() => toggle(key)} data-testid={`toggle-${key}`}><i /></button></div>;
  return <>
    <Heading eyebrow="MAKE IT YOURS" title="Settings" subtitle="A few preferences to make Achieva work for you." />
    <div className="section-grid"><Panel title="Your profile" sub="How you show up in Achieva"><div className="settings-row"><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span className="avatar" style={{ width: 35, height: 35 }}>MP</span><div><div className="row-title">Maya Patel</div><div className="row-sub">maya.patel@university.edu</div></div></div><button className="text-button" onClick={() => notify('Profile editor opened.')} data-testid="button-edit-profile">Edit profile</button></div><div className="settings-row"><div><div className="row-title">Program</div><div className="row-sub">Computer Science · Year 2</div></div><button className="text-button" onClick={() => notify('Program preferences opened.')} data-testid="button-edit-program">Edit</button></div></Panel>
      <Panel title="Notifications" sub="Just the updates you want">{row('deadlines', 'Assignment reminders', 'A heads-up before something is due')}{row('weekly', 'Weekly check-in', 'A gentle Sunday planning nudge')}{row('class', 'Study circle updates', 'Messages and group plans')}</Panel>
      <Panel title="Your study rhythm" sub="A plan that fits your life"><div className="settings-row"><div><div className="row-title">Weekly study goal</div><div className="row-sub">14 hours per week</div></div><select className="control-select" aria-label="Weekly study goal" data-testid="select-study-goal" onChange={() => notify('Weekly study goal updated.')}><option>14 hours</option><option>10 hours</option><option>12 hours</option><option>16 hours</option><option>18 hours</option></select></div><div className="settings-row"><div><div className="row-title">Week starts on</div><div className="row-sub">Your calendar preference</div></div><select className="control-select" aria-label="Week starts on" data-testid="select-week-start" onChange={() => notify('Calendar preference saved.')}><option>Monday</option><option>Sunday</option></select></div></Panel>
      <Panel title="Privacy & data" sub="Your academic life is yours">{row('privacy', 'Personal progress insights', 'Use your patterns to create helpful nudges')}<button className="text-button" style={{ paddingLeft: 0, marginTop: 8 }} onClick={() => notify('Your demo data is stored locally in this session.')} data-testid="button-privacy-details">Learn about your data <ArrowRight size={11} /></button></Panel>
    </div>
  </>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}
function AppRoutes({ session, setSession, tasks, toggleTask, notify }: { session: DemoSession | null; setSession: (session: DemoSession | null) => void; tasks: Task[]; toggleTask: (id: number) => void; notify: (message: string) => void }) {
  const [location, setLocation] = useLocation();
  const signOut = () => { clearDemoSession(); setSession(null); setLocation('/login'); };
  useEffect(() => {
    if (session?.role === 'advisor' && !location.startsWith('/advisor') && location !== '/login') setLocation('/advisor');
    if (session?.role === 'student' && location.startsWith('/advisor')) setLocation('/');
  }, [session, location, setLocation]);
  if (!session || location === '/login') return <LoginPage onSignedIn={setSession} />;
  if ((session.role === 'advisor' && !location.startsWith('/advisor')) || (session.role === 'student' && location.startsWith('/advisor'))) return null;
  if (session.role === 'advisor') return <AppShell notify={notify} session={session} onSignOut={signOut}><Switch>
    <Route path="/advisor"><AdvisorOverview /></Route>
    <Route path="/advisor/schedule"><AdvisorSchedule /></Route>
    <Route path="/advisor/courses"><AdvisorCourses /></Route>
    <Route path="/advisor/students"><AdvisorStudents /></Route>
    <Route component={NotFound} />
  </Switch></AppShell>;
  return <AppShell notify={notify} session={session} onSignOut={signOut}><Switch>
    <Route path="/"><Overview tasks={tasks} toggleTask={toggleTask} notify={notify} /></Route>
    <Route path="/workload"><WorkloadPage notify={notify} /></Route>
    <Route path="/risk-signals"><RiskPage notify={notify} /></Route>
    <Route path="/cohorts"><CohortsPage notify={notify} /></Route>
    <Route path="/alerts"><AlertsPage notify={notify} /></Route>
    <Route path="/schedule"><SchedulePage tasks={tasks} toggleTask={toggleTask} notify={notify} /></Route>
    <Route path="/courses"><CoursesPage notify={notify} /></Route>
    <Route path="/courses/:slug"><CourseDetail tasks={tasks} notify={notify} /></Route>
    <Route path="/settings"><SettingsPage notify={notify} /></Route>
    <Route component={NotFound} />
  </Switch></AppShell>;
}

function App() {
  const [tasks, setTasks] = useState(initialTasks);
  const [session, setSession] = useState<DemoSession | null>(() => readDemoSession());
  const [toast, setToast] = useState('');
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 2800); return () => window.clearTimeout(timer); }, [toast]);
  const notify = (message: string) => setToast(message);
  const toggleTask = (id: number) => setTasks((old) => old.map((task) => task.id === id ? { ...task, done: !task.done } : task));
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
    <RoutedErrorBoundary><AppRoutes session={session} setSession={setSession} tasks={tasks} toggleTask={toggleTask} notify={notify} /></RoutedErrorBoundary>
    {toast && <div className="toast" role="status" data-testid="status-toast">{toast}<button className="toast-dismiss" aria-label="Dismiss message" data-testid="button-dismiss-toast" onClick={() => setToast('')}><X size={12} /></button></div>}
    <Toaster />
  </WouterRouter></TooltipProvider></QueryClientProvider>;
}
export default App;
