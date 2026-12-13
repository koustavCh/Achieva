import { displayCourses } from './course-identity.ts'
import type { Data } from './types.ts'

export function sectionDependencies(data: Data, id: string) {
  return {
    students: data.students.filter((s) => s.courseIds.includes(id)).length,
    tasks: data.tasks.filter((t) => t.courseId === id).length,
    plans: data.plans.filter((p) => p.courseId === id).length,
    reminders: data.reminders.filter((r) => r.courseId === id).length,
  }
}

export function removeEmptyCourse(data: Data, id: string) {
  if (!data.courses.some((c) => c.id === id)) throw Error('This course no longer exists.')
  if (Object.values(sectionDependencies(data, id)).some(Boolean))
    throw Error('Archive this section to keep its records.')
  if (data.mailCourses?.includes(id)) {
    data.mailCourses = data.mailCourses.filter((c) => c !== id)
    if (!data.mailCourses.length) data.emailEnabled = false
  }
  data.courses = data.courses.filter((c) => c.id !== id)
  for (const k of Object.keys(data.preferences)) {
    if (k.endsWith(':favorite:' + id) || k.endsWith(':circle:' + id)) delete data.preferences[k]
  }
}

// Only project the records used for display. Saves always start from the full snapshot.
// Keep all student identities and their original enrollments for edit and deletion checks.
export function activeWorkspace(data: Data): Data {
  const hidden = new Set(data.courses.filter((c) => c.archived).map((c) => c.id))
  const courses = displayCourses(data.courses.filter((c) => !c.archived))
  if (!hidden.size) return { ...data, courses }
  const excluded = new Set(data.tasks.filter((t) => hidden.has(t.courseId)).map((t) => t.id))
  const visible = (r: { courseId?: string; taskId?: string }) =>
    !hidden.has(r.courseId ?? '') && !excluded.has(r.taskId ?? '')
  return {
    ...data,
    courses,
    tasks: data.tasks.filter(visible),
    grades: data.grades.filter(visible),
    plans: data.plans.filter(visible),
    reminders: data.reminders.filter(visible),
  }
}
