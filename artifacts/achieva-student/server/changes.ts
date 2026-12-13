import type { Data, Grade } from '../src/academic/types'
import { object, Problem } from './validation'

const writable = new Set([
  'students',
  'courses',
  'tasks',
  'plans',
  'reminders',
  'completed',
  'dismissed',
  'preferences',
  'mailTemplate',
  'mailManual',
  'mailCourses',
  'emailEnabled',
])
// The caller checks the base version first and validates the whole result after merging.
export function applyChanges(before: Data, input: unknown) {
  if (
    !object(input) ||
    !object(input.fields) ||
    !Array.isArray(input.grades) ||
    Object.keys(input.fields).some((name) => !writable.has(name)) ||
    Object.keys(input).some((name) => name !== 'fields' && name !== 'grades')
  )
    throw new Problem('Invalid workspace changes.')
  // A delete must be a separate operation after all dependencies have been
  // resolved. A combined update cannot silently cascade through a section.
  if ('courses' in input.fields) {
    if (!Array.isArray(input.fields.courses)) throw new Problem('Invalid course list.')
    const retained = new Set(input.fields.courses.map((c) => c?.id))
    const removed = new Set(before.courses.filter((c) => !retained.has(c.id)).map((c) => c.id))
    if (
      removed.size &&
      (before.students.some((s) => s.courseIds.some((id) => removed.has(id))) ||
        before.tasks.some((t) => removed.has(t.courseId)) ||
        before.plans.some((p) => removed.has(p.courseId)) ||
        before.reminders.some((r) => r.courseId && removed.has(r.courseId)))
    )
      throw new Problem(
        'Only empty sections can be deleted. Archive this section to keep its records.',
      )
  }
  // Copy grades because entry predictions are restored from the old version
  // during validation. Never let a draft mutate those source objects.
  const grades = new Map(
    before.grades.map((g) => [JSON.stringify([g.studentId, g.taskId]), { ...g }]),
  )
  const seen = new Set<string>()
  for (const entry of input.grades) {
    if (!Array.isArray(entry) || entry.length !== 3) throw new Problem('Invalid grade change.')
    const [studentId, taskId, points] = entry
    if (
      typeof studentId !== 'string' ||
      typeof taskId !== 'string' ||
      (points !== null && !Number.isFinite(points))
    )
      throw new Problem('Invalid grade change.')
    const key = JSON.stringify([studentId, taskId])
    if (seen.has(key)) throw new Problem('Duplicate grade change.')
    seen.add(key)
    if (points === null) {
      if (!grades.delete(key)) throw new Problem('This grade is no longer available.')
    } else {
      const grade: Grade = { studentId, taskId, points }
      grades.set(key, grade)
    }
  }
  return { ...before, ...input.fields, grades: [...grades.values()] }
}
