import { taskAlertId } from '../src/academic/task-alert'
import { studyPeersFor } from '../src/academic/study-circles'
import { isAssigned, type Data, type Plan, type Reminder } from '../src/academic/types'
import { studentTaskLabel } from '../src/academic/task-details'
import { applyChanges } from './changes'
import { object, Problem, requireCurrentAlertId } from './validation'

function requireOwn(condition: unknown): asserts condition {
  if (!condition) throw new Problem('Only your own study records can be changed.', 403)
}

// Use the same active enrollment and deadline checks for reads and writes.
// An archived section's history stays on the server, even when it was the
// student's only enrollment. A removed sample account never changes identity.
function studentScope(data: Data, studentId: string, team: boolean) {
  const student = data.students.find((s) => s.id === studentId &&
    (team ? studentId === 'team-student' && !s.demo : s.demo === true))
  if (!student)
    throw new Problem(
      team ? 'This Student login is unavailable. Use Instructor workspace settings to reset your testing records.'
        : 'This sample student is unavailable. Sign in as an instructor to review the roster.',
      403,
    )
  const courses = data.courses.filter((c) => !c.archived && student.courseIds.includes(c.id))
  const courseIds = new Set(courses.map((c) => c.id))
  const tasks = data.tasks.filter((t) => courseIds.has(t.courseId) && isAssigned(student, t))
  const taskIds = new Set(tasks.map((t) => t.id))
  const own = (row: Plan | Reminder) =>
    row.studentId === studentId &&
    (row.courseId === undefined || courseIds.has(row.courseId)) &&
    (row.taskId === undefined || taskIds.has(row.taskId))
  const prefs = new Set([studentId + ':target'])
  for (const c of courses) {
    prefs.add(studentId + ':favorite:' + c.id)
    prefs.add(studentId + ':circle:' + c.id)
  }
  const alerts = new Set<string>()
  for (const task of tasks) {
    alerts.add(taskAlertId('due', studentId, task.id))
    alerts.add(taskAlertId('risk', studentId, task.id))
  }
  return { student, courses, courseIds, tasks, taskIds, own, prefs, alerts }
}

export function studentData(data: Data, studentId: string, team = false): Data {
  const { student, courses, courseIds, tasks, taskIds, own, prefs, alerts } = studentScope(
    data,
    studentId,
    team,
  )
  const reads = Object.entries(data.riskReadAt ?? {}).filter(([key]) => alerts.has(key))
  // The sample Study circles screen needs shared group labels and counts.
  // Never return directory records, real classmates or private contact details.
  const studyPeers = studyPeersFor(data, studentId, courseIds)
  return {
    students: [
      {
        ...student,
        courseIds: student.courseIds.filter((id) => courseIds.has(id)),
        enrolledAt:
          student.enrolledAt &&
          Object.fromEntries(
            Object.entries(student.enrolledAt).filter(([id]) => courseIds.has(id)),
          ),
      },
    ],
    courses,
    tasks: tasks.map((task) =>
      student.enrolledAt?.[task.courseId] ? studentTaskLabel(task, data.tasks, tasks) : task,
    ),
    grades: data.grades.filter((g) => g.studentId === studentId && taskIds.has(g.taskId)),
    plans: data.plans.filter(own),
    reminders: data.reminders.filter(own),
    completed: { [studentId]: (data.completed[studentId] ?? []).filter((id) => taskIds.has(id)) },
    dismissed: data.dismissed.filter((key) => alerts.has(key)),
    ...(reads.length ? { riskReadAt: Object.fromEntries(reads) } : {}),
    preferences: Object.fromEntries(
      Object.entries(data.preferences).filter(([key]) => prefs.has(key)),
    ),
    studyPeers,
    emailEnabled: false,
  }
}

const writable = new Set([
  'plans',
  'reminders',
  'completed',
  'dismissed',
  'preferences',
  'emailEnabled',
])
const common = ['id', 'studentId', 'courseId', 'taskId', 'title']
const planKeys = new Set([...common, 'start', 'minutes', 'done', 'completedAt', 'seriesId'])
const reminderKeys = new Set([...common, 'at', 'read'])
const targets = new Set(['4', '6', '8', '10', '12', '14', '16', '18', '20', '24', '30', '35', '40'])

// A changed collection replaces only the visible student's part of it. Keep
// all other records (including hidden history) in the original owner snapshot.
// The API validates the resulting full snapshot before committing the write.
export function applyStudentChanges(data: Data, studentId: string, changes: unknown, team = false): Data {
  const { taskIds, own, prefs, alerts } = studentScope(data, studentId, team)
  requireOwn(object(changes) && object(changes.fields) && Array.isArray(changes.grades))
  const fields = changes.fields
  requireOwn(changes.grades.length === 0 && Object.keys(fields).every((key) => writable.has(key)))
  // workspaceUpdate always includes this flag, even on unrelated saves.
  requireOwn(!('emailEnabled' in fields) || fields.emailEnabled === false)
  const merged: Partial<Data> = {}
  function replace<T extends Plan | Reminder>(before: T[], incoming: unknown, keys: Set<string>) {
    requireOwn(Array.isArray(incoming))
    const retained = before.filter((row) => !own(row))
    const reserved = new Set(retained.map((row) => row.id))
    for (const item of incoming) {
      requireOwn(object(item) && Object.keys(item).every((k) => keys.has(k)))
      requireOwn(own(item as T) && typeof item.id === 'string' && !reserved.has(item.id))
    }
    return [...retained, ...incoming] as T[]
  }
  if ('plans' in fields) merged.plans = replace(data.plans, fields.plans, planKeys)
  if ('reminders' in fields)
    merged.reminders = replace(data.reminders, fields.reminders, reminderKeys)
  if ('completed' in fields) {
    const next = fields.completed
    requireOwn(object(next) && Object.keys(next).every((id) => id === studentId))
    const ids = next[studentId]
    requireOwn(Array.isArray(ids) && ids.every((id) => taskIds.has(id)))
    const hidden = (data.completed[studentId] ?? []).filter((id) => !taskIds.has(id))
    merged.completed = { ...data.completed, [studentId]: [...hidden, ...ids] }
  }
  if ('dismissed' in fields) {
    const next = fields.dismissed
    if (Array.isArray(next)) next.forEach(requireCurrentAlertId)
    requireOwn(
      Array.isArray(next) &&
        next.every((key) => alerts.has(key)) &&
        new Set(next).size === next.length,
    )
    merged.dismissed = [...data.dismissed.filter((key) => !alerts.has(key)), ...next]
  }
  if ('preferences' in fields) {
    requireOwn(object(fields.preferences))
    const preferences = { ...data.preferences }
    for (const key of prefs) delete preferences[key]
    for (const [key, value] of Object.entries(fields.preferences)) {
      requireOwn(prefs.has(key) && typeof value === 'string')
      requireOwn(key === studentId + ':target' ? targets.has(value) : value === 'yes')
      preferences[key] = value
    }
    merged.preferences = preferences
  }
  return applyChanges(data, { ...changes, fields: merged }, alerts)
}
