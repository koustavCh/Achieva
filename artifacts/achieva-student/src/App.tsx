import { TeamReset } from './academic/TeamReset'
import { Login } from './Login'
import { boundedRequest } from './academic/bounded-request'
import {
  storedProfile,
  listViewer,
  rememberProfile,
  clearProfile,
  profileHeaders,
  postHeaders,
  signOut,
} from './academic/profile-client'
import { readWorkspaceChoices, resumeProfile, saveWorkspaceChoices } from './academic/workspace-selection'
import { activeWorkspace } from './academic/course-records'
import { deviceZone } from './academic/task-details'
import { alertVisit, studentBell } from './academic/alert-navigation'
import { canKeepDraft, type Draft } from './academic/draft-recovery'
import { emptyUpdate, workspaceUpdate, type WorkspaceUpdate } from './academic/workspace-update'
import { checkStudySave, isStudySave, matchesStudySave } from './academic/study-save'
import { currentWorkspace, readWorkspace, workspaceRequest, WorkspaceTimeout } from './academic/workspace-request'
import { checkableRecord, deliveryReceipt, matchesRecordSave } from './academic/save-receipt'
import { announceWorkspaceSave, currentNotice, watchWorkspaceUpdates, type Notice } from './academic/workspace-sync'
import {
  workspaceRoute,
  newWorkspaceEntry,
  optInEntries,
  optInReturnScope,
  searchPage,
  searchTask,
  searchResults,
  type SearchTarget,
} from './academic/workspace-navigation'
import { useCallback, useEffect, useState, useMemo, useRef, useLayoutEffect } from 'react'
import {
  BookOpen,
  Bell,
  Users,
  GraduationCap,
  LayoutDashboard,
  ChevronDown,
  Menu,
  X,
  Search,
  CalendarDays,
  BookCheck,
  Activity,
  ChevronRight,
  Mail,
  UserRound,
  ClipboardList,
  Clock3,
  Settings,
  Info,
  LockKeyhole,
  LogOut,
} from 'lucide-react'
import { Context, Modal, useMenuDismissal, useWorkspace, workspaceSearchKey } from './academic/workspace'
import { initial, studentLabel } from './academic/student-identity'
import { accountNames, isAssigned, type Data, type State, type View, type Workspace } from './academic/types'
import {
  includesCourse,
  matchesStudent,
  matchesMessage,
  normalizeScope,
  unrestricted,
  type CourseScope,
} from './academic/course-scope'
import { riskSnapshot } from './academic/risk-reads'
import { nextWorkspaceTick, previewsMatch, readUpdatedPreviews } from './academic/workspace-clock'
import { Students, Gradebook } from './academic/Instructor'
import { Planner, Alerts, unreadAlerts } from './academic/Planner'
import { Signals, Emails } from './academic/Signals'
import { Courses, Workload, Cohorts } from './academic/Courses'
import { Overview } from './academic/Overview'

type Nav = [string, string, typeof BookOpen]
const summary: Nav = ['/', 'Overview', LayoutDashboard],
  risk: Nav = ['/risk', 'Risk signals', Activity],
  courses: Nav = ['/courses', 'Courses', BookOpen],
  roster: Nav = ['/students', 'Students', Users]
const nav: Record<View, Nav[]> = {
  instructor: [
    summary,
    roster,
    ['/gradebook', 'Gradebook', BookCheck],
    risk,
    courses,
    ['/emails', 'Emails', Mail],
  ],
  student: [
    summary,
    ['/planner', 'Study planner', CalendarDays],
    risk,
    courses,
    ['/workload', 'Workload', Clock3],
    ['/cohorts', 'Cohorts', Users],
    ['/alerts', 'Alerts', Bell],
  ],
}
type SearchEntry = SearchTarget & {
  url: string
  Icon: typeof BookOpen
  description?: string
}
const searchBatch = 20
const roleLabels = { instructor: 'Instructor', student: 'Student' }
const current = () => location.pathname + location.search
function titleFor(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(initial)
    .join('')
    .toUpperCase()
}
function Shell({ route, visit, logout }: { route: string; visit: number; logout: () => void }) {
  const w = useWorkspace(),
    { student, data, view, switchView, navigate } = w
  const [resetPending, setResetPending] = useState(false)
  const [popover, setPop] = useState(''),
    [search, setSearch] = useState(''),
    [limit, setLimit] = useState(searchBatch),
    [dialog, setDialog] = useState('')
  const now = Date.now()
  const personal = view === 'student',
    teach = view === 'instructor'
  const canPreview = w.profile.role === 'instructor'
  const previewing = canPreview && personal
  const name = previewing ? student?.name || 'Student' : accountNames[w.profile.role]
  const menuLabel = 'Account menu, ' + roleLabels[w.profile.role]
  const unread =
    personal && student
      ? unreadAlerts(data, student.id, w.risks, now, w.scope)
      : teach
        ? Number(
            w.mail.some(
              (m) =>
                (m.status === 'preview' || m.status === 'waiting' || m.status === 'failed') &&
                (!w.scope.ids.length ||
                  matchesMessage(
                    w.scope,
                    data.students.find((s) => s.id === m.studentId),
                    data.tasks.find((t) => t.id === m.taskId),
                  )),
            ),
          )
        : 0
  const active = workspaceRoute(route, view, nav[view]).page
  const go = (path: string) => {
    setPop('')
    setDialog('')
    navigate(path)
  }
  const [reminderRequest, setReminderRequest] = useState(0)
  const [targetDraft, setTargetDraft] = useState<{ key: string; hours: string }>()
  const targetKey = personal && student ? student.id + ':target' : undefined
  const selectedTarget = targetDraft?.key === targetKey ? targetDraft?.hours : undefined
  useEffect(() => {
    if (dialog !== 'settings' || targetDraft?.key !== targetKey) setTargetDraft(undefined)
  }, [dialog, targetKey])
  async function saveTarget(hours: string) {
    if (w.busy || !targetKey) return
    const key = targetKey
    setTargetDraft({ key, hours })
    let review = false
    await w.save((d) => {
      // Restoring the implicit default still needs to check an interrupted write.
      if ((d.preferences[key] || '14') !== hours) d.preferences[key] = hours
    }, 'Target saved', { kind: 'goal', key, onReview: () => { review = true } })
    if (!review) setTargetDraft(undefined)
  }
  function openRiskEmails() {
    if (active !== '/emails') return go('/emails')
    // The URL is already correct. Switch the subtab without remounting the
    // inbox or dropping a reply draft, filters, or the opt-in return entry.
    setPop('')
    setDialog('')
    setReminderRequest((n) => n + 1)
    window.scrollTo(0, 0)
  }
  const toggle = (id: string) => setPop((p) => (p === id ? '' : id))
  const menuTrigger = useMenuDismissal(!!popover, () => setPop(''))
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (workspaceSearchKey(e)) {
        e.preventDefault()
        setPop('')
        setSearch('')
        setLimit(searchBatch)
        setDialog('search')
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
    }
  }, [])
  useEffect(() => {
    setPop('')
    setDialog('')
  }, [route, view])
  const links = nav[view].map(([href, label, Icon]) => (
    <a
      aria-current={active === href ? 'page' : undefined}
      href={href}
      key={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return
        e.preventDefault()
        go(href)
      }}
    >
      <Icon size={17} />
      {label}
    </a>
  ))
  const options = personal
    ? data.students.map((s) => ({ name: studentLabel(s, data.students), id: s.id }))
    : []
  function openSearchResult(url: string) {
    const params = new URL(url, location.href).searchParams
    const person = data.students.find((s) => s.id === params.get('student'))
    const course =
      params.get('course') || data.tasks.find((t) => t.id === params.get('task'))?.courseId
    if (
      (course && !includesCourse(w.scope, course)) ||
      (person && !matchesStudent(w.scope, person))
    ) {
      w.setCourseId('all')
      w.notify('Course filters cleared to show this search result.')
    }
    go(url)
  }
  const searchZone = dialog === 'search' ? deviceZone() : undefined
  const entries = useMemo<SearchEntry[]>(() => {
    if (dialog !== 'search') return []
    const courses = data.courses.filter((c) => !personal || student?.courseIds.includes(c.id))
    const byId = new Map(courses.map((c) => [c.id, c]))
    return [
      ...nav[view].map(([url, label, Icon]) => ({ ...searchPage(url, label), Icon })),
      ...courses.map((c) => ({
        url: '/courses?course=' + encodeURIComponent(c.id),
        course: c,
        label: c.code + ' · ' + c.name,
        Icon: BookOpen,
      })),
      ...(!personal
        ? data.students.map((s) => ({
            url: teach ? '/students?student=' + s.id : '/risk?student=' + s.id,
            label: studentLabel(s, data.students),
            email: s.email,
            Icon: UserRound,
          }))
        : []),
      ...data.tasks
        .filter((t) => !personal || (student && isAssigned(student, t)))
        .sort((a, b) => b.due.localeCompare(a.due))
        .map((t) => ({
          url: teach ? '/gradebook?task=' + t.id : '/risk?task=' + t.id,
          course: byId.get(t.courseId),
          ...searchTask(t, data.tasks, byId.get(t.courseId)?.code ?? t.courseId),
          Icon: ClipboardList,
        })),
    ]
  }, [dialog, view, personal, teach, data, student, searchZone])
  const { total, shown: results } = searchResults(entries, search, limit)
  return (
    <>
      <header className="acHeader">
        <div className="acBar">
          <div className="acPopover mobileNav">
            <button
              ref={popover === 'mobile' ? menuTrigger : undefined}
              className="iconBtn"
              onClick={() => toggle('mobile')}
              aria-label="Navigation"
              aria-expanded={popover === 'mobile'}
            >
              <Menu />
            </button>
            {popover === 'mobile' && <nav className="drop mobileLinks">{links}</nav>}
          </div>
          <a
            href="/"
            className="wordmark"
            onClick={(e) => {
              e.preventDefault()
              go('/')
            }}
          >
            <img alt="" src="/favicon.svg" />
            Achieva
          </a>
          <nav className="acLinks" aria-label="Workspace">
            {links}
          </nav>
          <div className="acTools">
            <button
              className="iconBtn"
              aria-label="Search workspace"
              onClick={() => {
                setPop('')
                setDialog('search')
                setSearch('')
                setLimit(searchBatch)
              }}
            >
              <Search size={20} />
            </button>
            <button
              className="iconBtn"
              aria-label={personal ? studentBell(unread).label : teach ? 'Risk emails' : 'Risk signals'}
              onClick={
                teach
                  ? openRiskEmails
                  : () => {
                      setPop('')
                      setDialog('')
                      navigate('/alerts', studentBell(unread).mode)
                    }
              }
            >
              <Bell size={20} />
              {unread > 0 && <i className="bellDot" />}
            </button>
            <div className="acPopover">
              <button
                ref={popover === 'role' ? menuTrigger : undefined}
                aria-label={menuLabel}
                aria-labelledby="account-menu-label account-display-name"
                aria-expanded={popover === 'role'}
                className="acRole"
                onClick={() => toggle('role')}
              >
                <span id="account-menu-label" hidden>
                  {previewing ? menuLabel + ', previewing student' : menuLabel}
                </span>
                <span className="acAvatar" aria-hidden="true">{titleFor(name)}</span>
                <span className="roleText">
                  <b id="account-display-name">{name}</b>
                  <span>{roleLabels[view]}</span>
                </span>
                <ChevronDown size={16} />
              </button>
              {popover === 'role' && (
                <div className="drop roleDrop">
                  <div className="dropCaption">{roleLabels[w.profile.role]} account</div>
                  {canPreview && (
                    <button
                      disabled={w.busy || (!personal && !data.students.length)}
                      onClick={() => {
                        setPop('')
                        switchView(personal ? 'instructor' : 'student')
                      }}
                    >
                      {personal ? <BookOpen /> : <GraduationCap />}
                      {personal ? 'Exit student view' : 'Preview student view'}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      menuTrigger.current?.focus({ preventScroll: true })
                      setPop('')
                      setDialog('settings')
                    }}
                  >
                    <Settings />
                    Workspace settings
                  </button>
                  <hr />
                  <button disabled={w.busy} onClick={logout}>
                    <LogOut />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      <main className="acPage">
        {view === 'instructor' && w.storage && w.storage.usedBytes >= w.storage.maxBytes * 0.8 && (
          <aside className="acStorageWarning" role="status">
            <Info size={19} aria-hidden="true" />
            <span>
              <strong>
                Workspace storage is{' '}
                {Math.min(100, Math.floor((100 * w.storage.usedBytes) / w.storage.maxBytes))}% full.
              </strong>{' '}
              {(Math.max(0, w.storage.maxBytes - w.storage.usedBytes) / 1_000_000).toFixed(2)} MB
              remaining. Review storage before adding another class. Changes that exceed the limit
              cannot be saved.
            </span>
          </aside>
        )}
        {personal && canPreview && (
          <div className="asStudent">
            <GraduationCap size={19} /> <span>Student preview</span>
            <select
              aria-label="View as student"
              value={student?.id || ''}
              disabled={w.busy || !options.length}
              onChange={(e) => switchView('student', e.target.value)}
            >
              {!student && (
                <option value="" disabled>
                  {options.length ? 'Choose a student' : 'No students'}
                </option>
              )}
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button disabled={w.busy} onClick={() => switchView('instructor')}>
              Exit student view
            </button>
            {w.busy && <span role="status">Saving changes…</span>}
            <p>Edits save to this student’s records. Preview edits never send email.</p>
          </div>
        )}
        <div key={view + (personal ? student?.id : '') + route + '#' + visit}>
          {personal && !student ? (
            <div className="panel blank" role="status">
              {data.students.length
                ? 'This student is no longer available. Choose a student above to continue.'
                : 'Add a student to the roster in Instructor view first.'}
            </div>
          ) : active === '/students' ? (
            <Students />
          ) : active === '/gradebook' ? (
            <Gradebook />
          ) : active === '/planner' ? (
            <Planner />
          ) : active === '/alerts' ? (
            <Alerts />
          ) : active === '/risk' ? (
            <Signals />
          ) : active === '/emails' ? (
            <Emails reminderRequest={reminderRequest} />
          ) : active === '/courses' ? (
            <Courses />
          ) : active === '/workload' ? (
            <Workload />
          ) : active === '/cohorts' ? (
            <Cohorts />
          ) : (
            <Overview />
          )}
        </div>
        <footer className="acFoot">
          <span>
            <LockKeyhole size={14} />
            Private workspace
          </span>
          <button onClick={() => setDialog('settings')}>
            <Info size={14} />
            {data.students.some((s) => s.demo) ? 'Includes sample data' : 'Workspace details'}
          </button>
        </footer>
      </main>
      {dialog === 'search' && (
        <Modal title="Search workspace" onClose={() => setDialog('')}>
          <input
            data-initial-focus
            type="search"
            style={{ width: '100%' }}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setLimit(searchBatch)
            }}
            aria-label="Search"
            placeholder={personal ? 'Find a course or task' : 'Find a student, course or task'}
            onKeyDown={(e) => {
              // Enter can confirm an IME candidate before the search is complete.
              if (e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229 || e.keyCode === 229)
                return
              if (e.key === 'Enter' && results.length) {
                openSearchResult(results[0].url)
              }
            }}
          />
          <div className="findInfo">
            <span>Try a task’s due date or reference.</span>
            <strong role="status">
              {results.length} of {total} {total === 1 ? 'result' : 'results'}
            </strong>
          </div>
          <div className="findList" key={search}>
            {results.map((result) => {
              const { label, url, Icon } = result
              return (
                <button key={url} onClick={() => openSearchResult(url)}>
                  <Icon />
                  <span>
                    {label}
                    {result.description && <small>{result.description}</small>}
                  </span>
                  <ChevronRight className="end" />
                </button>
              )
            })}
            {results.length < total && (
              <button
                key="show-more"
                className="findMore"
                onClick={(e) => {
                  const previous = e.currentTarget.previousElementSibling
                  setLimit((n) => n + searchBatch)
                  // Move keyboard focus to the first newly revealed record.
                  requestAnimationFrame(() => {
                    const next = previous?.nextElementSibling
                    if (next instanceof HTMLButtonElement) next.focus()
                  })
                }}
              >
                Show more
              </button>
            )}
            {!results.length && <p className="blank">No matching results.</p>}
          </div>
        </Modal>
      )}
      {dialog === 'settings' && (
        <Modal title="Workspace settings" onClose={() => { if (!resetPending) setDialog('') }}>
          <div className="acSettings">
            <h3>Private access</h3>
            <p>
              {canPreview
                ? 'Signed in as Instructor. Student previews use the selected learner’s actual records. Changes made in a preview are saved.'
                : 'Signed in as Student. Your grades, plans and alerts belong to your testing profile.'}{' '}
              Sign out to change accounts.
            </p>
            {teach && w.storage && (
              <>
                <h3>Workspace storage</h3>
                <progress
                  aria-label="Workspace storage used"
                  className="acStorage"
                  value={Math.min(w.storage.usedBytes, w.storage.maxBytes)}
                  max={w.storage.maxBytes}
                />
                <p>
                  {(w.storage.usedBytes / 1_000_000).toFixed(2)} MB of{' '}
                  {w.storage.maxBytes / 1_000_000} MB used by your records and email history. You’ll
                  see a warning at 80%.
                </p>
              </>
            )}
            <h3>Data and notifications</h3>
            <p>
              {canPreview
                ? 'Only your verified Rutgers address can receive live test messages. Sample records stay in preview.'
                : 'Only the Instructor can enable email delivery to your verified address.'}{' '}
              The risk estimates use an illustrative model fitted to synthetic data.
            </p>
            {teach && w.teamRecipient && <TeamReset version={w.version} disabled={w.busy} onPending={setResetPending} />}
            {personal && student && (
              <label className="field">
                Weekly study target
                <select
                  disabled={w.busy}
                  value={selectedTarget ?? (data.preferences[student.id + ':target'] || '14')}
                  onChange={(e) => void saveTarget(e.target.value)}
                >
                  {[4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 30, 35, 40].map((v) => (
                    <option key={v} value={v}>
                      {v} hours
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selectedTarget && !w.busy && (
              <p role="status">
                Your selection of {selectedTarget} hours is unconfirmed. Review it and save again.
              </p>
            )}
            <div className="actions">
              <button className="btn" disabled={resetPending} onClick={() => setDialog('')}>
                Close
              </button>
              {selectedTarget && (
                <button className="btn primary" disabled={w.busy} onClick={() => void saveTarget(selectedTarget)}>
                  Save target
                </button>
              )}
              {teach && (
                <button className="btn primary" disabled={resetPending} onClick={openRiskEmails}>
                  Manage risk emails
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
export default function App() {
  const [token, setToken] = useState(resumeProfile)
  const [notice, setNotice] = useState(() =>
    !token && storedProfile()
      ? 'Your last selection could not be restored. Sign in again and check the student and courses.'
      : '',
  )
  const leave = useCallback((reason = '') => {
    clearProfile()
    history.replaceState({}, '', '/login')
    setNotice(reason)
    setToken('')
    window.scrollTo(0, 0)
  }, [])
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && token) {
        if (storedProfile() !== token) leave()
        else location.reload()
      }
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [token])
  if (!token)
    return (
      <Login
        notice={notice}
        onLogin={(next) => {
          clearProfile()
          rememberProfile(next)
          const nextPath = location.pathname === '/login' ? '/' : current()
          history.replaceState({}, '', nextPath)
          setNotice('')
          setToken(next)
          window.scrollTo(0, 0)
        }}
      />
    )
  return <WorkspaceSession key={token} token={token} leave={leave} />
}

function sessionNotice(status: number) {
  return status === 403
    ? 'The linked student is unavailable. Use Instructor workspace settings to reset your testing records.'
    : 'Your session expired. Please sign in again.'
}

function WorkspaceSession({ token, leave }: { token: string; leave: (reason?: string) => void }) {
  const [state, setState] = useState<State>()
  const [route, setRoute] = useState(current)
  const [visit, setVisit] = useState(0)
  const [conflict, setConflict] = useState('')
  const [revision, setRevision] = useState(0)
  const [preview, setPreview] = useState(false)
  const view: View = state?.profile.role === 'student' || preview ? 'student' : 'instructor'
  const inboxDrafts = useMemo(
    () =>
      view === 'instructor' && route.split('?')[0] === '/emails' && state?.emailConfigured
        ? { mailbox: '', drafts: new Map() }
        : undefined,
    [token, view, route, state?.emailConfigured],
  )
  const [activeId, setActive] = useState('')
  const [filters, setFilters] = useState<Record<string, CourseScope>>({})
  const [notice, setToast] = useState<Notice>(''),
    [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const opening = useRef<AbortController | null>(null)
  const interrupted = useRef<{ version: number; studentId?: string; changes: WorkspaceUpdate } | null>(null)
  const [needsReview, setNeedsReview] = useState(false)
  const deliveryCheck = useRef<number | null>(null)
  const [clock, tick] = useState(Date.now)
  const { data: currentData, risks, highSince } = useMemo(
    () =>
      state
        ? riskSnapshot(state.data, clock, undefined, view === 'instructor')
        : { data: undefined, risks: [], highSince: undefined },
    [state?.data, clock, view],
  )
  // Keep provider timing independent of draft and workspace revisions. The
  // server can extend a pause, but a delayed response cannot shorten it.
  const [observedHold, setObservedHold] = useState(0)
  const providerHold = Math.max(observedHold, state?.providerHold ?? 0)
  const observeHold = useCallback((response: Response) => {
    const until = Number(response.headers?.get('X-Achieva-Mail-Hold'))
    if (!Number.isSafeInteger(until) || until <= Date.now()) return
    setObservedHold((prior) => Math.max(prior, until))
    if (response.status === 429) announceWorkspaceSave()
  }, [])
  const previewWarning = useRef(false)
  const version = state?.version
  const profile = state?.profile
  useEffect(() => {
    if (version === undefined || !profile || busy || needsReview) return
    return watchWorkspaceUpdates({
      token,
      profile,
      version,
      mailStatus: view === 'instructor' && route.split('?')[0] === '/emails' ? observeHold : undefined,
      // Read-only panels can follow a posted grade. Never replace an editor's draft.
      editing: () => lock.current || !!document.querySelector('dialog[open]:not([data-refresh-safe])'),
      apply: (fresh) => {
        // Never merge stale data into a locally saved version. Keeping the
        // shell mounted also retains filters, inbox selection and drafts.
        setState((prior) => (prior?.version === version ? fresh : prior))
        tick(Date.now())
      },
      expired: (status) => leave(sessionNotice(status)),
      unavailable: () => setToast('Could not check for workspace changes. Retrying automatically.'),
    })
  }, [version, profile, view, busy, token, leave, route, needsReview, observeHold])
  useEffect(() => {
    if (!state) return
    const refresh = () => tick(Date.now())
    const next = Math.min(
      nextWorkspaceTick(state.data.tasks, clock, state.mail, state.data.reminders),
      providerHold > clock ? providerHold : Infinity,
    )
    const timer = window.setTimeout(refresh, Math.max(1, next - Date.now()))
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [state?.data, state?.mail, clock, providerHold])
  useEffect(() => {
    if (!state || busy || view !== 'instructor') return
    if (previewsMatch(state.data, risks, state.mail, clock, highSince)) {
      previewWarning.current = false
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    void readUpdatedPreviews({ ...state, data: currentData! }, risks, signal, token, highSince)
      .then((mail) => {
        if (signal.aborted || lock.current) return
        // Never replace an editor's data, or apply the response to a newer save.
        setState((latest) => (latest === state ? { ...latest, mail } : latest))
      })
      .catch((error) => {
        // A later clock tick or returning to the tab will retry without a save.
        if (signal.aborted || lock.current || previewWarning.current) return
        if (error instanceof Error && error.message === 'Profile expired') {
          leave('Your session expired. Please sign in again.')
          return
        }
        previewWarning.current = true
        setToast(error instanceof Error ? error.message : 'Could not refresh risk email previews.')
      })
    return () => controller.abort()
  }, [state, busy, risks, highSince, view, clock, token, leave])
  // Once selected, a missing ID must never resolve to an unrelated student's records.
  const signedInStudent = state?.profile.role === 'student' ? state.profile.studentId : activeId
  const student = state?.data.students.find((s) => s.id === signedInStudent)
  const activeData = useMemo(
    () => currentData && activeWorkspace(currentData, view === 'student' ? student : undefined),
    [currentData, view, student],
  )
  const noticeStudent = view === 'student' ? student?.id : undefined
  const toast = currentNotice(notice, version, noticeStudent)
  useEffect(() => {
    const pending = interrupted.current
    if (pending && (pending.version !== version || pending.studentId !== noticeStudent))
      interrupted.current = null
  }, [version, noticeStudent])
  const scopeKey = view === 'student' ? 'student-' + student?.id : view
  const available = useMemo(
    () =>
      activeData?.courses
        .filter((c) => view !== 'student' || student?.courseIds.includes(c.id))
        .map((c) => c.id) ?? [],
    [activeData, view, student],
  )
  const scope = useMemo(
    () => normalizeScope(filters[scopeKey], available, view === 'student'),
    [filters, scopeKey, available, view],
  )
  const courseId = scope.ids.length === 1 ? scope.ids[0] : 'all'
  const optInVisit = useRef<string | undefined>(history.state?.optInVisit?.id)
  useLayoutEffect(() => {
    if (!state) return
    const entry = view === 'instructor' ? history.state?.optInVisit : undefined
    optInVisit.current = entry?.id
    if (entry?.id) {
      // Remember changes made on either side, without storing recipient checks or drafts.
      try {
        history.replaceState({ ...history.state, optInVisit: { id: entry.id, scope } }, '')
      } catch {
        setConflict('The browser could not remember this visit. Check the course filter on return.')
      }
    }
  }, [route, visit, view, scope, !!state])
  function setScope(next: CourseScope) {
    setFilters((prev) => ({
      ...prev,
      [scopeKey]: normalizeScope(next, available, view === 'student'),
    }))
  }
  function setCourseId(id: string) {
    setScope(id === 'all' ? unrestricted : { ids: [id], match: 'any' })
  }
  async function openWorkspace() {
    // Keep the gate closed after success, including for clicks queued before
    // React replaced the launch screen. An unmounted session owns no request.
    if (opening.current || lock.current || state) return
    const controller = new AbortController()
    opening.current = controller
    setError('')
    try {
      const loaded = await readWorkspace(token, undefined, controller)
      if (opening.current !== controller) return
      if (typeof loaded === 'number') return leave(sessionNotice(loaded))
      const choices = readWorkspaceChoices(loaded)
      setPreview(choices.preview)
      setActive(choices.activeId)
      setFilters(choices.filters)
      setState((prior) => prior ?? loaded)
      tick(Date.now())
    } catch (e) {
      if (opening.current !== controller) return
      opening.current = null
      setError(e instanceof Error ? e.message : 'Could not open the workspace.')
    }
  }
  useLayoutEffect(() => {
    if (!state) return
    const { address } = workspaceRoute(route, view, nav[view])
    if (route !== address && route === current()) {
      history.replaceState({}, '', address)
      setRoute(address)
    }
  }, [route, view, !!state])
  // Refresh the current entry on navigation (including Back and Forward),
  // before any child can act on an old selection after a reload.
  useLayoutEffect(() => {
    if (!profile) return
    const saved = saveWorkspaceChoices(
      profile,
      { preview, activeId, filters },
      storedProfile() === token,
    )
    if (!saved)
      setConflict(
        'The browser could not remember your selections. Sign in again after reloading and check the student and courses before editing.',
      )
  }, [profile, preview, activeId, filters, route, visit, token])
  useEffect(() => {
    if (!state) return
    const expiresAt = state.profile.expiresAt
    const expire = () => {
      if (Date.now() >= expiresAt) leave('Your session expired. Please sign in again.')
    }
    const t = window.setTimeout(expire, Math.max(0, expiresAt - Date.now() + 50))
    window.addEventListener('focus', expire)
    return () => {
      clearTimeout(t)
      window.removeEventListener('focus', expire)
    }
  }, [state?.profile.expiresAt])
  useEffect(() => {
    void openWorkspace()
    const pop = () => {
      const restore = optInReturnScope(optInVisit.current, history.state?.optInVisit)
      if (restore) setFilters((prev) => ({ ...prev, instructor: restore }))
      setRoute(current())
      setVisit((v) => v + 1)
    }
    window.addEventListener('popstate', pop)
    return () => {
      opening.current?.abort()
      opening.current = null
      window.removeEventListener('popstate', pop)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setToast(''), 4200)
    return () => clearTimeout(timer)
  }, [notice])
  function navigate(p: string, mode?: Parameters<Workspace['navigate']>[1]) {
    const bell = (mode === 'alerts-unread' || mode === 'alerts-all') && p === '/alerts' && view === 'student'
    if (bell || newWorkspaceEntry(p, current())) {
      if (p === route) setVisit((v) => v + 1)
      // Preserve a quota fallback even if the browser reloads before React commits the visit.
      const checkpoint = history.state?.workspaceSelection
      const carry = checkpoint ? { workspaceSelection: checkpoint } : {}
      if (bell && profile && student) {
        const alertStatus = alertVisit(profile, student.id, mode === 'alerts-unread' ? 'Unread' : 'All')
        history.pushState({ ...carry, alertStatus }, '', p)
      } else if (mode === 'opt-in-roster' && view === 'instructor' && p === '/students') {
        const trip = optInEntries(scope)
        history.replaceState({ ...history.state, optInVisit: trip.emails }, '')
        history.pushState({ ...carry, optInVisit: trip.students }, '', p)
        setScope(unrestricted)
      } else if (typeof mode === 'object' && view === 'student' && profile && student) {
        // Allow an explicit course visit to focus Risk without widening the shared selection.
        const riskList = {
          viewer: listViewer(profile, view, student.id),
          scopeKey: JSON.stringify([scope.match, scope.ids]),
          temporaryCourse: mode.temporaryCourse,
        }
        history.pushState({ ...carry, riskList }, '', p)
      } else if (mode === 'course-list' && view === 'student') {
        // Carry only this list's filters between a card and its Back button.
        // The original list keeps its own snapshot for browser Back and Forward.
        history.pushState({ ...carry, courseList: history.state?.courseList }, '', p)
      } else {
        history.pushState(carry, '', p)
      }
    }
    setRoute(current())
    window.scrollTo(0, 0)
  }
  function switchView(role: View, sid?: string) {
    if (state?.profile.role !== 'instructor' || lock.current) return
    setToast('')
    interrupted.current = null
    if (role === 'student' && !sid && !activeId) sid = state?.data.students[0]?.id
    if (sid) {
      setConflict('')
      setActive(sid)
    }
    setPreview(role === 'student')
    navigate('/')
  }
  // A missing acknowledgment is never evidence that a consent or delivery
  // change failed. Replace stale editors only with an authenticated snapshot.
  async function reviewInterruptedSave(previous: State, requested = false, record?: WorkspaceUpdate) {
    const latest = await readWorkspace(token, previous).catch(() => undefined)
    if (typeof latest === 'number') {
      leave(sessionNotice(latest))
      return
    }
    setToast('')
    interrupted.current = null
    // A regular course, task, or score editor is safe to leave mounted when
    // the authenticated recheck finds no commit. Retain the pending change
    // in case it commits late and the user tries to restore the original.
    if (record && latest?.version === previous.version) {
      interrupted.current = { version: previous.version, changes: record }
      const warning = 'The save could not be confirmed. Your draft is still open. Review it before saving again.'
      setToast(warning)
      const alert = Array.from(document.querySelectorAll('.dialogError')).at(-1)
      if (alert) alert.textContent = warning
      return
    }
    if (!latest || (!requested && latest.version === previous.version)) {
      setNeedsReview(true)
      return
    }
    if (latest.version > previous.version) announceWorkspaceSave()
    setNeedsReview(false)
    setState(latest)
    tick(Date.now())
    setRevision((v) => v + 1)
    setConflict(
      'The save was interrupted. Review the refreshed records and email settings before editing again. No action was repeated.',
    )
  }
  async function persist(
    update: ((draft: Data) => void) | null,
    message?: string,
    draft?: Draft,
    retry?: string,
    selection?: import('./academic/types').MailTarget[],
  ) {
    if (!state || needsReview || lock.current || (view === 'student' && (retry || selection))) return false
    lock.current = true
    setBusy(true)
    document.querySelectorAll('.dialogError').forEach((el) => (el.textContent = ''))
    let checking: WorkspaceUpdate | undefined
    let checkingMail = false
    let reviewInstructorWrite: WorkspaceUpdate | undefined
    function confirmed(latest: State, text = 'Changes confirmed in the workspace.') {
      interrupted.current = null
      setConflict('')
      setState(latest)
      announceWorkspaceSave()
      tick(Date.now())
      setToast({ text, version: latest.version, studentId: noticeStudent })
      return true
    }
    try {
      if ((selection || retry) && deliveryCheck.current === state.version) {
        // The last send had no usable receipt. This attempt may only refresh
        // the list. Require a new review against a reachable workspace.
        const latest = await readWorkspace(token, state)
        if (typeof latest === 'number') {
          leave(sessionNotice(latest))
          return false
        }
        deliveryCheck.current = null
        setState(latest)
        tick(Date.now())
        setRevision((v) => v + 1)
        setConflict('Delivery statuses refreshed. Review them before sending any reminders.')
        return false
      }
      const before = currentData ?? state.data
      const data = structuredClone(before)
      update?.(data)
      const changes = update ? workspaceUpdate(before, data, clock) : undefined
      if (
        changes &&
        (view === 'instructor' || draft?.kind === 'goal' || draft?.kind === 'study') &&
        emptyUpdate(before, changes)
      ) {
        // Reverting an interrupted edit to its earlier value only looks like
        // a no-op locally. Check first, without posting a compensating write.
        const pending = interrupted.current
        if (pending?.version === state.version && pending.studentId === noticeStudent) {
          const latest = await readWorkspace(token, state).catch(() => undefined)
          if (typeof latest === 'number') {
            leave(sessionNotice(latest))
            return false
          }
          if (!latest) {
            if (draft?.kind === 'goal') draft.onReview?.()
            throw Error('Could not check the earlier save. Your draft is still open. Try again.')
          }
          if (latest.version > state.version) {
            const matched = matchesRecordSave(state, latest, pending.changes, noticeStudent)
            interrupted.current = null
            setState(latest)
            tick(Date.now())
            if (matched && draft?.kind === 'goal' && pending.changes.fields.preferences?.[draft.key]) {
              announceWorkspaceSave()
              draft.onReview?.()
              const warning = 'The earlier target was saved. Review your selected hours and save again to change it.'
              setToast(warning)
              const alert = Array.from(document.querySelectorAll('.dialogError')).at(-1)
              if (alert) alert.textContent = warning
              return false
            }
            if (matched && draft?.kind === 'record') {
              announceWorkspaceSave()
              throw Error('The earlier score was saved. Review your draft and save again to change it.')
            }
            if (draft && canKeepDraft(draft, state, latest)) {
              if (draft.kind === 'goal') draft.onReview?.()
              throw Error('The workspace changed. Review your draft before saving again.')
            }
            setRevision((v) => v + 1)
            setConflict('The workspace changed. Review the latest records before making another edit.')
            return false
          }
        }
        interrupted.current = null
        setToast({ text: 'No changes to save.', version: state.version, studentId: noticeStudent })
        return true
      }
      const study = noticeStudent && changes && isStudySave(changes) ? changes : undefined
      checking =
        changes && draft && checkableRecord(state, changes, noticeStudent) ? changes : study
      checkingMail = !!(selection || retry)
      const path = selection ? '/api/send' : retry ? '/api/retry' : '/api/state'
      reviewInstructorWrite = !checking && view === 'instructor' ? changes : undefined
      const { res, body: response } = await workspaceRequest(path, {
        method: retry || selection ? 'POST' : 'PUT',
        headers: { ...profileHeaders(token), ...postHeaders },
        body: JSON.stringify({
          version: state.version,
          ...(view === 'student' && state.profile.role === 'instructor' ? { preview: true } : {}),
          ...(selection
            ? { selection }
            : retry
              ? { id: retry }
              : { changes }),
        }),
      })
      if (res.status === 429) observeHold(res)
      if ((res.status === 408 || res.status >= 500) && reviewInstructorWrite)
        throw Error('The save could not be verified.')
      if (!res.ok) {
        reviewInstructorWrite = undefined
        checking = undefined
        checkingMail = false
      }
      if (res.status === 401) {
        leave('Your session expired. Please sign in again.')
        return false
      }
      if (res.status === 409) {
        // Discard stale confirmation closures and selections. Never replay a destructive action.
        setToast('')
        const prior = interrupted.current
        const latest = await readWorkspace(token, state).catch(() => {
          if (draft?.kind === 'goal') draft.onReview?.()
          throw Error(
            draft
              ? 'Could not refresh the workspace. Your draft is still open. Try saving again.'
              : 'Could not refresh the workspace. Check the latest records before trying again.',
          )
        })
        if (typeof latest === 'number') {
          leave(sessionNotice(latest))
          return false
        }
        setState(latest)
        tick(Date.now())
        interrupted.current = null
        if (prior && prior.version === state.version && prior.studentId === noticeStudent) {
          if (
            study && matchesStudySave(state, prior.changes, latest) && matchesStudySave(state, study, latest)
          )
            return confirmed(latest)
          if (
            changes && draft &&
            matchesRecordSave(state, latest, prior.changes, noticeStudent) &&
            matchesRecordSave(state, latest, changes, noticeStudent)
          )
            return confirmed(latest)
        }
        if (draft && canKeepDraft(draft, state, latest)) {
          if (draft.kind === 'goal') draft.onReview?.()
          // Keep local inputs mounted. A second, explicit submit must validate
          // them against the refreshed workspace and use its new version.
          setConflict('')
          const warning =
            'The workspace changed in another window. Your draft is still open. Review it and save again.'
          const alert = Array.from(document.querySelectorAll('.dialogError')).at(-1)
          if (alert) alert.textContent = warning
          else setToast(warning)
          return false
        }
        setRevision((v) => v + 1)
        if (
          view === 'student' &&
          student &&
          !latest.data.students.some((s) => s.id === student.id)
        ) {
          setConflict(
            'This student was removed in another window. Your action was cancelled. Choose another student or exit Student view.',
          )
          return false
        }
        setRoute(current())
        setConflict(
          latest.version !== state.version
            ? 'The workspace changed in another window. Your action was cancelled. Review the latest records before trying again.'
            : 'The workspace is busy. Your action was cancelled. Review the records and try again in a moment.',
        )
        return false
      }
      if (res.ok && (!currentWorkspace(response, state) || response.version <= state.version))
        throw Error('Could not verify this update. Check the latest records before trying again.')
      reviewInstructorWrite = undefined
      checking = undefined
      checkingMail = false
      interrupted.current = null
      if (!res.ok) throw Error(response.error || 'Could not save changes.')
      setConflict('')
      setState(response)
      announceWorkspaceSave()
      tick(Date.now())
      if (selection) {
        const targets = new Set(selection.map((m) => JSON.stringify([m.studentId, m.taskId])))
        const accepted = response.mail.filter(
          (m: import('./academic/types').Mail) =>
            m.status === 'sent' && targets.has(JSON.stringify([m.studentId, m.taskId])),
        ).length
        setToast(
          accepted +
            ' of ' +
            selection.length +
            ' accepted by the provider.' +
            (accepted < selection.length ? ' Check delivery statuses.' : ''),
        )
      } else {
        const changedRisk = study?.alerts?.some(
          ([key, read]) => read && key.startsWith('risk:') && !response.data.dismissed.includes(key),
        )
        setToast({
          text: changedRisk
            ? 'Risk changed while saving. Review the latest unread alerts.'
            : message || 'Changes saved',
          version: response.version,
          studentId: noticeStudent,
        })
      }
      return true
    } catch (e) {
      let message = e instanceof Error ? e.message : 'Could not save. Please try again.'
      if (reviewInstructorWrite) {
        const { fields } = reviewInstructorWrite
        const keepRecord =
          draft?.kind === 'record' &&
          fields.emailEnabled === state.data.emailEnabled &&
          Object.keys(fields).every((key) => ['emailEnabled', 'courses', 'tasks'].includes(key))
        await reviewInterruptedSave(state, false, keepRecord ? reviewInstructorWrite : undefined)
        return false
      }
      let noticeVersion = state.version
      if (checking && isStudySave(checking) && noticeStudent) {
        const latest = await checkStudySave(token, state, checking)
        if (typeof latest === 'number') {
          leave(sessionNotice(latest))
          return false
        }
        if (latest) return confirmed(latest)
        interrupted.current = { version: state.version, studentId: noticeStudent, changes: checking }
        message = 'Could not confirm the save. Check the latest records before trying again.'
      } else if (checking || checkingMail || e instanceof WorkspaceTimeout) {
        // An interrupted mutation may still commit. Check once without replaying
        // it or rebasing an editor on top of competing changes.
        const latest = await readWorkspace(token, state).catch(() => undefined)
        if (typeof latest === 'number') {
          leave(sessionNotice(latest))
          return false
        }
        if (checkingMail) {
          const receipt = latest && deliveryReceipt(state, latest, selection, retry)
          if (latest && receipt) return confirmed(latest, receipt)
          deliveryCheck.current = latest && latest.version > state.version ? null : state.version
          if (latest) {
            setState(latest)
            tick(Date.now())
          }
          setRevision((v) => v + 1)
          setConflict('Delivery could not be confirmed. Check the latest delivery statuses and provider log before retrying.')
          return false
        }
        if (checking) {
          if (latest && matchesRecordSave(state, latest, checking, noticeStudent))
            return confirmed(latest)
          interrupted.current = { version: state.version, studentId: noticeStudent, changes: checking }
          if (draft?.kind === 'goal') draft.onReview?.()
        } else if (latest && latest.version > state.version && !draft) {
          noticeVersion = latest.version
          setState(latest)
          tick(Date.now())
          setRevision((v) => v + 1)
        }
        message = selection || retry
          ? 'Delivery could not be confirmed. Check the latest delivery statuses before retrying.'
          : 'Could not confirm the save. Check the latest records before trying again.'
      }
      setToast(noticeStudent ? { text: message, version: noticeVersion, studentId: noticeStudent } : message)
      const el = Array.from(document.querySelectorAll('.dialogError')).at(-1)
      if (el) el.textContent = message
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const inboxRequest = useCallback(
    async <T,>(
      path: string,
      { signal, body }: { signal?: AbortSignal; body?: unknown } = {},
    ): Promise<T> => {
      if (view !== 'instructor' || !/^\/api\/inbox(?:[/?]|$)/.test(path))
        throw Error('Open the instructor inbox to continue.')
      const posting = body !== undefined
      try {
        const { res: response, body: result } = await boundedRequest(
          path,
          {
            method: posting ? 'POST' : 'GET',
            cache: 'no-store',
            redirect: 'error',
            mode: 'same-origin',
            signal,
            headers: { ...profileHeaders(token), ...(posting ? postHeaders : {}) },
            body: posting ? JSON.stringify(body) : undefined,
          },
          {
            // A reply can require both a provider lookup and an outbound request.
            timeout: path.endsWith('/reply') ? 30_000 : undefined,
            skipBody: (res) => res.status === 401,
          },
        )
        if (response.status === 429 && !signal?.aborted) observeHold(response)
        if (response.status === 401 && !signal?.aborted) {
          leave('Your session expired. Please sign in again.')
          throw Error('Please sign in again.')
        }
        if (!response.ok) throw Error(result.error || 'Could not complete this inbox request.')
        return result as T
      } catch (error) {
        if (error instanceof TypeError || error instanceof SyntaxError || error instanceof WorkspaceTimeout)
          throw Error(
            path.endsWith('/reply')
              ? 'Sending could not be confirmed. Refresh the thread before retrying.'
              : 'The inbox could not be reached. Check your connection and try again.',
          )
        throw error
      }
    },
    [token, view, leave, observeHold],
  )
  async function testDelivery() {
    if (lock.current || view !== 'instructor') throw Error('Reopen delivery settings to test.')
    lock.current = true
    setBusy(true)
    try {
      const { res: response, body: result } = await workspaceRequest('/api/test-delivery', {
        method: 'POST',
        headers: { ...profileHeaders(token), ...postHeaders },
        body: '{}',
      })
      if (response.status === 429) observeHold(response)
      if (response.status === 401) {
        leave('Your session expired. Please sign in again.')
        return ''
      }
      if (!response.ok || result.accepted !== true || !/^[A-F0-9]{8}$/.test(result.code))
        throw Error(result.error || 'Check the provider log before retrying.')
      return result.code as string
    } catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError || error instanceof WorkspaceTimeout)
        throw Error('Delivery could not be confirmed. Check the provider log before retrying.')
      throw error
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function logout() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await signOut(token)
      leave()
    } catch {
      // Close this tab's local profile even when the server cannot confirm revocation.
      leave('This tab was locked. Server sign-out is unconfirmed. Close this tab on a shared device.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (needsReview && state)
    return (
      <main className="launch">
        <h1>Check the interrupted save</h1>
        <p role="alert">
          The saved records and email permissions could not be confirmed. Delivery may be active.
          Check the current workspace before continuing. This check won’t repeat your save.
        </p>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            if (lock.current) return
            lock.current = true
            setBusy(true)
            try {
              await reviewInterruptedSave(state, true)
            } finally {
              lock.current = false
              setBusy(false)
            }
          }}
        >
          {busy ? 'Checking…' : 'Check saved records'}
        </button>
        <button className="btn" disabled={busy} onClick={logout}>
          Sign out
        </button>
      </main>
    )
  if (!state)
    return (
      <main className="launch">
        <img src="/favicon.svg" alt="Achieva" />
        {error ? (
          <>
            <p>{error}</p>
            <button className="btn" disabled={busy} onClick={() => void openWorkspace()}>
              Try again
            </button>
            <button className="btn" disabled={busy} onClick={logout}>
              Sign out
            </button>
          </>
        ) : (
          <span>Opening Achieva…</span>
        )}
      </main>
    )
  const paused = view === 'instructor' && providerHold > Date.now()
  const value: Workspace = {
    ...state,
    providerHold: paused ? providerHold : undefined,
    mail: paused
      ? state.mail.map((m) =>
          m.status === 'sent' || m.status === 'queued' || (m.retryAfter ?? 0) >= providerHold
            ? m
            : { ...m, retryAfter: providerHold },
        )
      : state.mail,
    catalog: state.data,
    data: activeData!,
    view,
    student,
    scope,
    setScope,
    courseId,
    setCourseId,
    risks,
    busy,
    save: persist,
    unconfirmedGoal:
      noticeStudent && interrupted.current?.version === version &&
      interrupted.current?.studentId === noticeStudent && interrupted.current.changes.fields.preferences
        ? noticeStudent + ':target'
        : undefined,
    sendMail: (targets) => persist(null, undefined, undefined, undefined, targets),
    testDelivery,
    inboxRequest,
    inboxDrafts,
    retryMail: (id) => persist(null, 'Email status updated', undefined, id),
    notify: setToast,
    switchView,
    navigate,
  }
  return (
    <Context.Provider value={value}>
      <Shell key={revision} route={route} visit={visit} logout={logout} />
      {conflict && (
        <div className="acToast acConflict" role="alert">
          <Info size={20} />
          <span>{conflict}</span>
          <button aria-label="Dismiss update notice" onClick={() => setConflict('')}>
            <X size={18} />
          </button>
        </div>
      )}
      {toast && (
        <div className="acToast" role="status">
          {toast}
          <button onClick={() => setToast('')} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
    </Context.Provider>
  )
}
