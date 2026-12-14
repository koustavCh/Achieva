import { includesCourse, unrestricted } from './course-scope.ts'
import {
  id,
  isAssigned,
  type Data,
  type Plan,
  type Reminder,
  type Risk,
  type Student,
  type Task,
} from './types.ts'

export const linkedId = (planId: string) => 'plan-' + planId

// Earlier saves can have a plan-prefixed ID even after an alert moved to
// another task, another course or Personal. Those reminders are independent.
export function isPlanReminder(plan: Plan | undefined, reminder: Reminder) {
  return (
    !!plan &&
    plan.studentId === reminder.studentId &&
    linkedId(plan.id) === reminder.id &&
    plan.courseId === reminder.courseId &&
    plan.taskId === reminder.taskId
  )
}

export function linkedReminder(d: Data, plan: Plan) {
  return d.reminders.find((r) => isPlanReminder(plan, r))
}

// Removing a task can leave both a plan and a previously moved reminder with
// no task. Retire stale IDs before clearing the only evidence of the move.
export function unlinkDeletedTask(d: Data, taskId: string) {
  const plans = new Map(d.plans.map((p) => [linkedId(p.id), p]))
  for (const r of d.reminders) {
    const plan = plans.get(r.id)
    if (
      plan &&
      plan.studentId === r.studentId &&
      (plan.taskId === taskId || r.taskId === taskId) &&
      !isPlanReminder(plan, r)
    )
      r.id = id()
    if (r.taskId === taskId) delete r.taskId
  }
  for (const p of d.plans) if (p.taskId === taskId) delete p.taskId
}

function standalone(d: Data, r: Reminder) {
  const alert = { ...r, id: id() }
  if (r.taskId && !d.tasks.some((t) => t.id === r.taskId && t.courseId === r.courseId))
    delete alert.taskId
  return alert
}

export function removePlans(d: Data, sid: string, remove: (p: Plan) => boolean) {
  const removed = new Map<string, Plan>()
  d.plans = d.plans.filter((p) => {
    if (p.studentId !== sid || !remove(p)) return true
    removed.set(linkedId(p.id), p)
    return false
  })
  if (!removed.size) return
  d.reminders = d.reminders.flatMap((r) => {
    const plan = removed.get(r.id)
    if (!plan || r.studentId !== sid) return [r]
    return isPlanReminder(plan, r) ? [] : [standalone(d, r)]
  })
}

export function savePlan(d: Data, plan: Plan, alert?: Pick<Reminder, 'title' | 'at' | 'read'>) {
  // Check the original plan before replacing it, even if its new task or course
  // happens to match the destination of a previously moved alert.
  removePlans(d, plan.studentId, (p) => p.id === plan.id)
  d.plans.push(plan)
  if (alert)
    d.reminders.push({
      id: linkedId(plan.id),
      studentId: plan.studentId,
      courseId: plan.courseId,
      taskId: plan.taskId,
      title: alert.title,
      at: alert.at,
      read: plan.done || alert.read,
    })
}

export function setPlanDone(d: Data, planId: string, done: boolean) {
  const plan = d.plans.find((p) => p.id === planId)
  if (!plan) return
  const reopened = plan.done && !done
  if (!plan.done && done) plan.completedAt = new Date().toISOString()
  if (!done) delete plan.completedAt
  plan.done = done
  const reminder = linkedReminder(d, plan)
  // Keep the time and title. Reopening restores the alert without creating a duplicate.
  if (reminder && (done || reopened)) reminder.read = done
}

export function saveReminder(d: Data, reminder: Reminder) {
  const plan = d.plans.find(
    (p) => p.studentId === reminder.studentId && linkedId(p.id) === reminder.id,
  )
  const existing = d.reminders.find(
    (r) => r.studentId === reminder.studentId && r.id === reminder.id,
  )
  const moved =
    plan && (!isPlanReminder(plan, reminder) || (existing && !isPlanReminder(plan, existing)))
  d.reminders = d.reminders.filter((r) => r !== existing)
  d.reminders.push(
    moved ? standalone(d, reminder) : { ...reminder, read: !!plan?.done || reminder.read },
  )
}

// A missing task parameter is a deliberate blank editor. A supplied task must
// identify exactly one active assignment for the current learner.
export function editorTask(
  data: Pick<Data, 'tasks' | 'courses'>,
  student: Student,
  ids: string[],
): Task | null | undefined {
  if (!ids.length) return undefined
  if (ids.length !== 1 || !ids[0].trim()) return null
  const task = data.tasks.find((t) => t.id === ids[0])
  if (!task || !isAssigned(student, task)) return null
  return data.courses.some((c) => c.id === task.courseId && !c.archived) ? task : null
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
  const muted = new Map(
    data.plans
      .filter((p) => p.studentId === sid && (p.done || (p.taskId && !assigned.has(p.taskId))))
      .map((p) => [linkedId(p.id), p]),
  )
  const items: AlertItem[] = data.reminders
    .filter(
      (r) =>
        r.studentId === sid &&
        (!r.courseId || student.courseIds.includes(r.courseId)) &&
        !isPlanReminder(muted.get(r.id), r) &&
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
