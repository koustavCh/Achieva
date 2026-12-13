import { searchKey } from './student-identity.ts'
import { taskDescription } from './task-details.ts'
import { localInput, type Task, type View } from './types.ts'

// Keep course detail paths and existing aliases working. An address that belongs
// to another view must not survive beside a fallback Overview or on refresh.
export function workspaceRoute(
  route: string,
  view: View,
  links: readonly [string, ...unknown[]][],
) {
  const path = route.split('?')[0]
  const raw = path.replace(/^\/advisor(\/|$)/, '/')
  const page =
    raw === '/risk-signals'
      ? '/risk'
      : raw === '/schedule' && view === 'student'
        ? '/planner'
        : raw.startsWith('/courses/')
          ? '/courses'
          : raw
  if (!links.some(([href]) => href === page)) return { page: '/', address: '/' }
  const canonical = raw === '/schedule' && view === 'student' ? '/planner' : raw
  const address = view !== 'advisor' ? canonical + route.slice(path.length) : route
  return { page, address }
}

// Opening an explicit record is different from Back. A new history entry lets
// Back restore the old search even when the two addresses are identical.
export function newWorkspaceEntry(target: string, current: string) {
  if (target !== current) return true
  const params = new URLSearchParams(target.split('?')[1])
  return params.has('task') || params.has('student')
}

// Keep month and day together so “Dec 12” cannot match a Dec 7 deadline
// at 12 PM. Pad single-digit days to distinguish Dec 1 from Dec 10.
function taskTerms(value: string) {
  return searchKey(value).replace(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec) (\d{1,2})\b/g,
    (_, month, day) => month + '-' + day.padStart(2, '0'),
  )
}

export function searchTask(task: Task, tasks: readonly Task[], code: string) {
  const label = task.title + ' · ' + code
  const description = taskDescription(task, tasks)
  // Match the local calendar date used by the task editor and every part of
  // the displayed description, including a duplicate task's short reference.
  const day = localInput(new Date(task.due)).slice(0, 10)
  const keywords = taskTerms([label, description, day].join(' '))
  return { label, description, keywords }
}

export function searchResults<T extends { label: string; email?: string; keywords?: string }>(
  entries: T[],
  query: string,
  limit: number,
) {
  const needle = searchKey(query)
  const words = taskTerms(needle).split(' ')
  const matches = needle
    ? entries.filter(({ label, email, keywords }) =>
        keywords
          ? words.every((word) => keywords.includes(word))
          : searchKey(label).includes(needle) || (email && searchKey(email).includes(needle)),
      )
    : entries
  return { total: matches.length, shown: matches.slice(0, limit) }
}
