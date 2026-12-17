import { matchesCourseQuery } from './course-identity.ts'
import { searchKey } from './student-identity.ts'
import { taskDescription } from './task-details.ts'
import { localInput, type Course, type Task, type View } from './types.ts'
import { unrestricted, type CourseScope } from './course-scope.ts'

// Only the opt-in shortcut deliberately changes courses while navigating.
// Pair the two history entries so ordinary tab changes keep sharing one filter.
export function optInEntries(scope: CourseScope) {
  const id = crypto.randomUUID()
  return {
    emails: { id, scope },
    students: { id, scope: unrestricted },
  }
}

export function optInReturnScope(previousId: string | undefined, entry: unknown) {
  const saved = entry as { id?: string; scope?: CourseScope } | null
  if (typeof previousId !== 'string' || !previousId || saved?.id !== previousId) return
  const scope = saved.scope
  if (
    !Array.isArray(scope?.ids) ||
    !scope.ids.every((id) => typeof id === 'string' && id.length > 0) ||
    (scope.match !== 'any' && scope.match !== 'all')
  )
    return
  return { ids: scope.ids, match: scope.match }
}

// Keep course detail paths and existing aliases working. An address that belongs
// to another view must not survive beside a fallback Overview or on refresh.
export function workspaceRoute(
  route: string,
  view: View,
  links: readonly [string, ...unknown[]][],
) {
  const path = route.split('?')[0]
  const canonical = path === '/schedule' && view === 'student' ? '/planner' : path
  const page =
    canonical === '/risk-signals'
      ? '/risk'
      : canonical.startsWith('/courses/')
        ? '/courses'
        : canonical
  if (!links.some(([href]) => href === page)) return { page: '/', address: '/' }
  return { page, address: canonical + route.slice(path.length) }
}

// Opening an explicit record is different from Back. A new history entry lets
// Back restore the old search even when the two addresses are identical.
export function newWorkspaceEntry(target: string, current: string) {
  if (target !== current) return true
  const params = new URLSearchParams(target.split('?')[1])
  return params.has('task') || params.has('student')
}

// Keep a copied date intact so a course term cannot supply the deadline year.
// Pad clock hours and join the meridiem so 1:00 PM excludes 11:00 PM and 1:00 AM.
// Keep repeated-hour zones attached so "EST" cannot match a title like "Test".
export function taskTerms(value: string) {
  return searchKey(value.replace(/,/g, ' '))
    .replace(
      /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec) (\d{1,2})\b(?: (\d{4})\b)?/g,
      (_, month, day, year) => month + '-' + day.padStart(2, '0') + (year ? '-' + year : ''),
    )
    .replace(
      /(^| )(\d{1,2}):([0-5]\d) ?(am|pm)\b(?: (gmt(?:[+-]\d{1,2}(?::\d{2})?)?|(?:[abcehmnp]|ak|ha)[sd]t)\b)?/g,
      (_, space, hour, minute, ampm, zone) =>
        space + hour.padStart(2, '0') + ':' + minute + ampm + (zone ? '[' + zone + ']' : ''),
    )
}

export function searchTask(task: Task, tasks: readonly Task[], code: string) {
  const label = task.title + ' · ' + code
  const description = taskDescription(task, tasks)
  // Match the local calendar date used by the task editor and every part of
  // the displayed description, including a duplicate task's short reference.
  const day = localInput(new Date(task.due)).slice(0, 10)
  const keywords = taskTerms([label, description, day].join(' '))
  return { label, description, keywords, title: taskTerms(task.title) }
}

export function searchPage(url: string, label: string) {
  return url === '/cohorts'
    ? { url, label, keywords: 'cohorts study circles', description: 'Study circles' }
    : { url, label }
}

export type SearchTarget = {
  label: string
  email?: string
  keywords?: string
  course?: Course
  title?: string
}

export function searchResults<T extends SearchTarget>(entries: T[], query: string, limit: number) {
  const needle = searchKey(query)
  const terms = taskTerms(needle)
  const words = terms.split(' ')
  const matches = needle
    ? entries.filter(({ label, email, keywords, course, title }) => {
        if (course) return matchesCourseQuery(course, keywords ? terms : needle, keywords ?? '', title)
        if (keywords) return words.every((word) => keywords.includes(word))
        return searchKey(label).includes(needle) || (email && searchKey(email).includes(needle))
      })
    : entries
  return { total: matches.length, shown: matches.slice(0, limit) }
}
