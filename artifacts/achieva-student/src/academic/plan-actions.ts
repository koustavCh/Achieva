import { includesCourse, unrestricted } from './course-scope.ts'
import { isAssigned, type Data, type Reminder, type Risk, type Student, type Task } from './types.ts'

export const linkedId = (planId: string) => 'plan-' + planId

export function setPlanDone(d: Data, planId: string, done: boolean) {
  const plan = d.plans.find((p) => p.id === planId)
  if (!plan) return
  const reopened = plan.done && !done
  plan.done = done
  const reminder = d.reminders.find((r) => r.studentId === plan.studentId && r.id === linkedId(planId))
  // Keep the time and title. Reopening restores the alert without creating a duplicate.
  if (reminder && (done || reopened)) reminder.read = done
}

export function saveReminder(d: Data, reminder: Reminder) {
  const linked = d.plans.find(
    (p) => p.studentId === reminder.studentId && linkedId(p.id) === reminder.id,
  )
  d.reminders = d.reminders.filter((r) => r.studentId !== reminder.studentId || r.id !== reminder.id)
  d.reminders.push({ ...reminder, read: !!linked?.done || reminder.read })
}

export function assignedTasks(data: Data, student: Student) {
  return new Map(data.tasks.filter((t) => isAssigned(student, t)).map((t) => [t.id, t]))
}

export const gradedIds = (data: Data, sid: string) =>
  new Set(data.grades.filter((g) => g.studentId === sid).map((g) => g.taskId))

export type AlertItem = {
  id: string
  type: 'risk' | 'due' | 'personal'
  read: boolean
  at: string
  title: string
  later: boolean
  task?: Task
  courseId?: string
  reminder?: Reminder
}
export function alertsFor(data: Data, sid: string, risks: Risk[], now: number): AlertItem[] {
  const student = data.students.find((s) => s.id === sid)
  if (!student) return []
  const high = new Set(
    risks.filter((r) => r.studentId === sid && r.level === 'High').map((r) => r.taskId),
  )
  const done = gradedIds(data, sid)
  for (const taskId of data.completed[sid] ?? []) done.add(taskId)
  // Older saves sometimes changed only the plan's done flag. Derive visibility from
  // the current session as well as the stored reminder so those alarms stay quiet.
  const assigned = assignedTasks(data, student)
  const muted = new Set(
    data.plans
      .filter((p) => p.studentId === sid && (p.done || (p.taskId && !assigned.has(p.taskId))))
      .map((p) => linkedId(p.id)),
  )
  const items: AlertItem[] = data.reminders
    .filter(
      (r) =>
        r.studentId === sid &&
        !muted.has(r.id) &&
        (!r.courseId || student.courseIds.includes(r.courseId)) &&
        (!r.taskId || assigned.has(r.taskId)),
    )
    .map((r) => ({
      id: r.id,
      type: 'personal',
      read: r.read,
      at: r.at,
      title: r.title,
      later: !r.read && Date.parse(r.at) > now,
      courseId: r.courseId,
      reminder: r,
      task: r.taskId ? assigned.get(r.taskId) : undefined,
    }))
  for (const task of assigned.values()) {
    if (done.has(task.id)) continue
    const remaining = Date.parse(task.due) - now
    const type = high.has(task.id) ? 'risk' : 'due'
    if (type === 'due' && remaining > 48 * 3_600_000) continue
    const key = type + ':' + sid + ':' + task.id
    items.push({
      id: key,
      type,
      read: data.dismissed.includes(key),
      at: task.due,
      title: task.title,
      task,
      later: false,
      courseId: task.courseId,
    })
  }
  const rank = (item: AlertItem) => (item.later ? 1 : item.read ? 2 : 0)
  return items.sort((a, b) => rank(a) - rank(b) || Date.parse(a.at) - Date.parse(b.at))
}

export function unreadAlerts(
  data: Data,
  studentId: string,
  risks: Risk[],
  now = Date.now(),
  scope = unrestricted,
) {
  return alertsFor(data, studentId, risks, now).filter(
    (a) => !a.read && !a.later && (!a.courseId || includesCourse(scope, a.courseId)),
  ).length
}
