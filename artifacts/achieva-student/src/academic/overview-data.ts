import { includesCourse, matchesStudent, type CourseScope } from './course-scope.ts'
import { isAssigned, type Student, type Task } from './types.ts'

// The Grade shortcut must match enrollment and assignment cutoffs even if the
// workspace contains records that are outside the current course selection.
export function gradeEntryHint(students: Student[], tasks: Task[], scope: CourseScope) {
  if (!students.length) return 'Add a student first.'
  const visible = students.filter((student) => matchesStudent(scope, student))
  if (!visible.length) return 'Change the course filter or add a student.'
  const available = tasks.some(
    (t) => includesCourse(scope, t.courseId) && visible.some((s) => isAssigned(s, t)),
  )
  return available ? '' : 'Add a task for an enrolled student first.'
}

// Distribute residual tenths by largest remainder. Displayed shares add up to 100.0%
// even for tied or repeating fractions, without changing the underlying counts.
export function percentShares(counts: readonly number[]) {
  const total = counts.reduce((sum, n) => sum + n, 0)
  if (!total) return counts.map(() => 0)
  const units = counts.map((n) => Math.floor((n * 1000) / total))
  const remainder = 1000 - units.reduce((sum, n) => sum + n, 0)
  const order = counts
    .map((n, i) => ({ i, fraction: (n * 1000) % total }))
    .sort((a, b) => b.fraction - a.fraction)
  for (const { i } of order.slice(0, remainder)) units[i]++
  return units.map((n) => n / 10)
}

export function upcomingTasks(tasks: Task[], now: number, openIds?: Set<string>) {
  return tasks
    .filter((t) => Date.parse(t.due) > now && (!openIds || openIds.has(t.id)))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due) || a.title.localeCompare(b.title))
}

// Only ungraded, unfinished student work belongs in the overdue list.
export function pastDueTasks(tasks: Task[], now: number, openIds: Set<string>) {
  return tasks
    .filter((t) => openIds.has(t.id) && Date.parse(t.due) <= now)
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due) || a.title.localeCompare(b.title))
}
