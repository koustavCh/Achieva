import { taskAlertId } from './task-alert.ts'
import { includesCourse, unrestricted } from './course-scope.ts'
import { sameRecords } from './workspace-update.ts'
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
    (plan.courseId === reminder.courseId || (!reminder.courseId && !!reminder.taskId)) &&
    plan.taskId === reminder.taskId
  )
}

// A task may be the only course link in a saved reminder. Resolve it from
// the caller's visible tasks before filtering, editing or unlinking the task.
export function reminderCourse(r: Reminder, tasks: ReadonlyMap<string, Task>) {
  return r.courseId ?? (r.taskId ? tasks.get(r.taskId)?.courseId : undefined)
}

// Equivalent UTC and offset timestamps identify the same alert occurrence.
export function reminderReadAt(reminder: Reminder | undefined, at: number) {
  return !!reminder?.read && Date.parse(reminder.at) === at
}

export function linkedReminder(d: Data, plan: Plan) {
  return d.reminders.find((r) => isPlanReminder(plan, r))
}

// Removing a task can leave both a plan and a previously moved reminder with
// no task. Retire stale IDs before clearing the only evidence of the move.
export function unlinkDeletedTask(d: Data, taskId: string) {
  const plans = new Map(d.plans.map((p) => [linkedId(p.id), p]))
  const removedCourse = d.tasks.find((t) => t.id === taskId)?.courseId
  for (const r of d.reminders) {
    const plan = plans.get(r.id)
    if (
      plan &&
      plan.studentId === r.studentId &&
      (plan.taskId === taskId || r.taskId === taskId) &&
      !isPlanReminder(plan, r)
    )
      r.id = id()
    if (r.taskId === taskId) {
      if (!r.courseId && removedCourse) r.courseId = removedCourse
      delete r.taskId
    }
  }
  for (const p of d.plans) if (p.taskId === taskId) delete p.taskId
}

type DraftId = (key: string) => string

function standalone(d: Data, r: Reminder, draftId: DraftId, retiringTasks?: ReadonlySet<string>) {
  const alert = { ...r, id: draftId('detached:' + r.id) }
  if (r.taskId) {
    const task = d.tasks.find((t) => t.id === r.taskId)
    // A legacy Personal reminder can retain its former plan's ID and a stale
    // task link. Retiring that enrollment must not delete the detached reminder.
    if (!task || (r.courseId ? r.courseId !== task.courseId : retiringTasks?.has(r.taskId)))
      delete alert.taskId
    else alert.courseId = task.courseId
  }
  return alert
}

export function removePlans(
  d: Data,
  sid: string,
  remove: (p: Plan) => boolean,
  retiringTasks?: ReadonlySet<string>,
  draftId: DraftId = id,
) {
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
    return isPlanReminder(plan, r) ? [] : [standalone(d, r, draftId, retiringTasks)]
  })
}

export function savePlan(
  d: Data,
  plan: Plan,
  alert?: Pick<Reminder, 'title' | 'at' | 'read'>,
  draftId: DraftId = id,
) {
  // Replacing a session also reorders its linked reminder. Preserve both
  // positions when the editor only normalized a timestamp or field order.
  const prior = d.plans.find((p) => p.id === plan.id && p.studentId === plan.studentId)
  if (
    prior &&
    Date.parse(prior.start) === Date.parse(plan.start) &&
    sameRecords(prior, { ...plan, start: prior.start })
  ) {
    const previous = linkedReminder(d, prior)
    if (
      (!alert && !previous) ||
      (alert && previous &&
        previous.title === alert.title &&
        Date.parse(previous.at) === Date.parse(alert.at) &&
        previous.read === (plan.done || alert.read))
    )
      return
  }
  // Check the original plan before replacing it, even if its new task or course
  // happens to match the destination of a previously moved alert.
  removePlans(d, plan.studentId, (p) => p.id === plan.id, undefined, draftId)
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

export function saveReminder(d: Data, reminder: Reminder, draftId: DraftId = id) {
  if (reminder.taskId && !reminder.courseId) {
    const task = d.tasks.find((t) => t.id === reminder.taskId)
    if (task) reminder = { ...reminder, courseId: task.courseId }
  }
  const plan = d.plans.find(
    (p) => p.studentId === reminder.studentId && linkedId(p.id) === reminder.id,
  )
  const index = d.reminders.findIndex(
    (r) => r.studentId === reminder.studentId && r.id === reminder.id,
  )
  const existing = d.reminders[index]
  const moved =
    plan && (!isPlanReminder(plan, reminder) || (existing && !isPlanReminder(plan, existing)))
  if (moved) {
    if (existing) d.reminders.splice(index, 1)
    d.reminders.push(standalone(d, reminder, draftId))
    return
  }
  const next = { ...reminder, read: !!plan?.done || reminder.read }
  // Keep list position and the original field order on an unchanged save.
  if (!existing) d.reminders.push(next)
  else if (
    existing.title !== next.title ||
    Date.parse(existing.at) !== Date.parse(next.at) ||
    existing.courseId !== next.courseId ||
    existing.taskId !== next.taskId ||
    existing.read !== next.read
  )
    d.reminders[index] = next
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
    .map((r) => {
      const courseId = reminderCourse(r, assigned)
      return {
        id: r.id,
        type: 'personal' as const,
        read: r.read,
        at: r.at,
        title: r.title,
        later: !r.read && Date.parse(r.at) > now,
        courseId,
        reminder: courseId === r.courseId ? r : { ...r, courseId },
        task: r.taskId ? assigned.get(r.taskId) : undefined,
      }
    })
  for (const task of assigned.values()) {
    if (done.has(task.id)) continue
    const remaining = Date.parse(task.due) - now
    const type = high.has(task.id) ? 'risk' : 'due'
    if (type === 'due' && remaining > 48 * 3_600_000) continue
    const key = taskAlertId(type, sid, task.id)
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
