import { termLabel } from './course-identity.ts'
import { sessionWhen, timeReferences } from './planner-time.ts'
import { studentTaskLabel, taskQualifier, reminderDetail } from './task-details.ts'
import { isAssigned, type Data, type Student, type Task } from './types.ts'

// Both profiles describe only the learner's active assignments. The catalog
// supplies the original course code before shared display labels are added.
export function alertLabels(data: Data, student: Student, catalog?: Data) {
  const active = new Set(data.courses.map((c) => c.id))
  const courses = new Map<string, string>()
  for (const c of (catalog ?? data).courses) {
    if (!active.has(c.id) || !student.courseIds.includes(c.id)) continue
    const suffix =
      (c.section ? ' · Section ' + c.section : '') + (c.semester ? ' · ' + termLabel(c) : '')
    courses.set(c.id, c.code.endsWith(suffix) ? c.code : c.code + suffix)
  }
  const tasks = data.tasks.filter((t) => courses.has(t.courseId) && isAssigned(student, t))
  const cache = new Map<
    string,
    { course: string; due: string; qualifier: string; detail: string }
  >()
  const describe = (task: Task) => {
    const saved = cache.get(task.id)
    if (saved) return saved
    const visible = studentTaskLabel(task, data.tasks, tasks)
    const course = courses.get(task.courseId) ?? task.courseId
    const qualifier = taskQualifier(visible, tasks)
    const detail = qualifier ? sessionWhen(task.due) + reminderDetail(visible, tasks) : ''
    const due = detail || sessionWhen(task.due)
    const result = { course, due, detail, qualifier: ' · ' + course + qualifier }
    cache.set(task.id, result)
    return result
  }
  const assigned = new Map(tasks.map((t) => [t.id, t]))
  const references = timeReferences(
    data.reminders
      .filter((r) => r.studentId === student.id)
      .map((r) => {
        if (!r.taskId || r.courseId) return r
        return { ...r, courseId: assigned.get(r.taskId)?.courseId }
      }),
    (id) => {
      const task = assigned.get(id)
      return !!task && !!describe(task).detail
    },
  )
  return { courses, describe, references }
}
