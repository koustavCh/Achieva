import { normalizeScope, type CourseScope } from './course-scope.ts'
import { profileKey, storedProfile } from './profile-client.ts'
import { optInReturnScope } from './workspace-navigation.ts'
import type { Profile, State } from './types.ts'

type Choices = { preview: boolean; activeId: string; filters: Record<string, CourseScope> }
const filterKey = 'ach-course-filters'

// The filter value is written last, even when no courses are selected. Without
// it, only the history entry containing the replacement can resume this tab.
// A newly opened address can inherit session storage without its history.
export function resumeProfile() {
  const token = storedProfile()
  if (!token || history.state?.workspaceSelection) return token
  try {
    return sessionStorage.getItem(filterKey) ? token : ''
  } catch {
    return ''
  }
}

// Only keep opaque IDs and Any/All. Never put the profile grant, student names,
// searches or academic records into a selection checkpoint.
function readFilters(raw: unknown, state: State) {
  const filters: Choices['filters'] = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return filters
  const { profile, data } = state
  const available = data.courses.map((course) => course.id)
  const students = new Map(data.students.map((student) => ['student-' + student.id, student]))
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'instructor' && profile.role === 'instructor')
      filters[key] = normalizeScope(value, available)
    const student = students.get(key)
    if (student && (profile.role === 'instructor' || profile.studentId === student.id))
      filters[key] = normalizeScope(value, student.courseIds, true)
  }
  return filters
}

export function readWorkspaceChoices(state: State): Choices {
  const { profile } = state
  const instructor = profile.role === 'instructor'
  const fallback = history.state?.workspaceSelection
  let preview = false,
    activeId = '',
    scopes: unknown
  if (fallback?.role === profile.role && fallback.expiresAt === profile.expiresAt) {
    preview = fallback.preview === true
    activeId = typeof fallback.activeId === 'string' ? fallback.activeId : ''
    scopes = fallback.filters
  } else {
    try {
      const saved = sessionStorage.getItem(filterKey)
      // An in-memory session can have preview preferences without a saved
      // grant or filter. A persisted session must have a complete selection.
      if (saved || (saved == null && !storedProfile())) {
        preview = sessionStorage.getItem('ach-view') === 'student'
        activeId = sessionStorage.getItem('ach-student') || ''
        scopes = JSON.parse(saved || '{}')
      }
    } catch {
      // Storage can be unavailable even though this tab is still signed in.
    }
  }
  const filters = readFilters(scopes, state)
  if (!instructor) return { preview: false, activeId: '', filters }
  const entry = history.state?.optInVisit
  const restored = optInReturnScope(entry?.id, entry)
  if (restored) filters.instructor = restored
  // A deleted ID must reach the unavailable screen, never another student's records.
  if (preview && !activeId) activeId = state.data.students[0]?.id ?? ''
  return { preview, activeId, filters }
}

// Keep shared selections across ordinary visits. If a write fails, the current
// history entry takes precedence over stale or partially written session keys.
export function saveWorkspaceChoices(profile: Profile, choices: Choices, canReload: boolean) {
  let saved = false
  try {
    if (profile.role === 'instructor') {
      sessionStorage.setItem('ach-view', choices.preview ? 'student' : 'instructor')
      if (choices.activeId) sessionStorage.setItem('ach-student', choices.activeId)
    }
    sessionStorage.setItem(filterKey, JSON.stringify(choices.filters))
    saved = true
  } catch {
    // A full store can still return an older choice on the next read.
  }
  if (!canReload || (saved && !history.state?.workspaceSelection)) return true
  try {
    const next = { ...history.state }
    if (saved) delete next.workspaceSelection
    else next.workspaceSelection = { role: profile.role, expiresAt: profile.expiresAt, ...choices }
    history.replaceState(next, '')
    // Invalidate partial saves independently of the history copy. Shrinking
    // a value can succeed under quota, even when storing a new key cannot.
    if (!saved && sessionStorage.getItem(filterKey)) {
      try {
        sessionStorage.setItem(filterKey, '')
      } catch {
        sessionStorage.removeItem(filterKey)
      }
    }
    return true
  } catch {
    // If the backup failed or old choices could not be invalidated, keep
    // this session in memory and ask for a new sign-in on reload.
    try {
      sessionStorage.removeItem(profileKey)
    } catch {
      // The visible warning is still needed if browser storage is blocked.
    }
    return false
  }
}
