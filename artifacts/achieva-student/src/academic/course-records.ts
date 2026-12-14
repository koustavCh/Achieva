import { displayCourses } from './course-identity.ts'
import { studentTaskLabel } from './task-details.ts'
import { isAssigned, type Data, type Student } from './types.ts'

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
export function activeWorkspace(data: Data, learner?: Student): Data {
  // Student preview and sign-in use the same sections and titles, regardless
  // of the current course filter or other sections in the instructor's catalog.
  const hidden = new Set(
    data.courses
      .filter((c) => c.archived || (learner && !learner.courseIds.includes(c.id)))
      .map((c) => c.id),
  )
  const courses = displayCourses(data.courses.filter((c) => !hidden.has(c.id)), !!learner)
  if (!hidden.size && !learner?.enrolledAt) return { ...data, courses }
  const excluded = new Set(
    data.tasks
      .filter((t) => hidden.has(t.courseId) || (learner && !isAssigned(learner, t)))
      .map((t) => t.id),
  )
  const tasks = data.tasks.filter((t) => !excluded.has(t.id))
  const visible = (r: { courseId?: string; taskId?: string }) =>
    !hidden.has(r.courseId ?? '') && !excluded.has(r.taskId ?? '')
  return {
    ...data,
    courses,
    // Preserve the Gradebook reference for a visible assignment whose
    // otherwise identical sibling predates this student's enrollment.
    tasks: learner?.enrolledAt
      ? tasks.map((t) => studentTaskLabel(t, data.tasks, tasks))
      : tasks,
    grades: data.grades.filter(visible),
    plans: data.plans.filter(visible),
    reminders: data.reminders.filter(visible),
  }
}
