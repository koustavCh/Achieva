import type { Student } from './types.ts'

// An empty list represents the unfiltered workspace. Keeping an explicit
// selection of every course distinct allows intersection across all of them.
export type CourseScope = { ids: string[]; match: 'any' | 'all' }
export const unrestricted: CourseScope = { ids: [], match: 'any' }

export function includesCourse(scope: CourseScope, id: string) {
  return !scope.ids.length || scope.ids.includes(id)
}
export function matchesStudent(scope: CourseScope, s: Pick<Student, 'courseIds'>) {
  if (!scope.ids.length) return true
  const enrolled = (id: string) => s.courseIds.includes(id)
  return scope.match === 'all' ? scope.ids.every(enrolled) : scope.ids.some(enrolled)
}

export function normalizeScope(value: unknown, available: string[], personal = false): CourseScope {
  if (!value || typeof value !== 'object' || !('ids' in value) || !Array.isArray(value.ids))
    return unrestricted
  const selected = new Set(value.ids)
  const ids = available.filter((id) => selected.has(id))
  if (!ids.length) return unrestricted
  const all = !personal && ids.length > 1 && 'match' in value && value.match === 'all'
  return { ids, match: all ? 'all' : 'any' }
}
export function toggleCourse(scope: CourseScope, id: string, available: string[]) {
  const ids = scope.ids.includes(id) ? scope.ids.filter((x) => x !== id) : [...scope.ids, id]
  return normalizeScope({ ...scope, ids }, available)
}

// Course detail links can narrow the displayed tasks without widening a roster.
export function focusedCourse(scope: CourseScope, id: string | null) {
  return id && scope.ids.length > 1 && scope.ids.includes(id) ? id : ''
}

export function matchesMessage(
  scope: CourseScope,
  who: Pick<Student, 'courseIds'> | undefined,
  task: { courseId: string } | undefined,
) {
  return (
    !scope.ids.length ||
    !!(who && task && includesCourse(scope, task.courseId) && matchesStudent(scope, who))
  )
}
