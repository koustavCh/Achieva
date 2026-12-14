import { searchKey } from './student-identity.ts'
import { matchesCourseQuery } from './course-identity.ts'
import { matchesDeadline } from './signal-deadline.ts'
import type { Course, Risk, Task } from './types.ts'
export const taskOrders = {
  soon: 'Earliest due',
  late: 'Latest due',
  risk: 'Highest risk',
  course: 'Course A–Z',
  title: 'Task A–Z',
  kind: 'Assessment type',
}
export const dueWindows = {
  all: 'All dates',
  late: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  future: 'Later than 7 days',
}
export const checklistDefaults = {
  query: '',
  types: [] as string[],
  levels: [] as string[],
  when: 'all' as keyof typeof dueWindows,
  order: 'soon' as keyof typeof taskOrders,
}
export function taskResults(
  tasks: Task[],
  filters: typeof checklistDefaults,
  now: number,
  sections: ReadonlyMap<string, Course>,
  risks: Map<string, Risk>,
  done: boolean,
) {
  const { order, types, levels, when } = filters
  const query = searchKey(filters.query)
  const code = (id: string) => sections.get(id)?.code ?? ''
  const today = new Date(now).toDateString()
  const end = now + 7 * 86400_000
  const due = (t: Task) => Date.parse(t.due)
  const score = (t: Task) => risks.get(t.id)?.probability ?? -1
  const matches = tasks.filter((t) => {
    const time = due(t)
    if (types.length && !types.includes(t.kind)) return false
    if (!done && levels.length && !levels.includes(risks.get(t.id)?.level ?? '')) return false
    if (when === 'late' && !done && time > now) return false
    // Keep the historical date filter on completed tasks. Open work uses the
    // same deadline boundary as Risk signals and Gradebook.
    if (
      when === 'today' &&
      (done ? new Date(time).toDateString() !== today : !matchesDeadline(time, true, now, 'today'))
    )
      return false
    if (when === 'week' && (time <= now || time > end)) return false
    if (when === 'future' && time <= end) return false
    if (!query) return true
    const course = sections.get(t.courseId)
    return !!course && matchesCourseQuery(course, query, t.title + ' ' + t.kind, t.title)
  })
  return matches.sort((a, b) => {
    const delta = due(a) - due(b)
    const cmp =
      order === 'late'
        ? -delta
        : order === 'risk' && !done
          ? score(b) - score(a)
          : order === 'course'
            ? code(a.courseId).localeCompare(code(b.courseId))
            : order === 'title'
              ? a.title.localeCompare(b.title)
              : order === 'kind'
                ? a.kind.localeCompare(b.kind)
                : 0
    return cmp || delta || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })
}
