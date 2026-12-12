import { linkedId } from './plan-actions.ts'
import type { Data } from './types.ts'

export function dropEnrollment(d: Data, sid: string, removed: string[], all = false) {
  const taskIds = new Set(d.tasks.filter((t) => removed.includes(t.courseId)).map((t) => t.id))
  d.grades = d.grades.filter((g) => g.studentId !== sid || (!all && !taskIds.has(g.taskId)))
  const removedPlans = new Set(
    d.plans
      .filter(
        (p) =>
          p.studentId === sid && (all || removed.includes(p.courseId) || taskIds.has(p.taskId ?? '')),
      )
      .map((p) => p.id),
  )
  // A linked reminder can have its own course or be edited into a personal alert.
  const linkedReminders = new Set(Array.from(removedPlans, linkedId))
  d.plans = d.plans.filter((p) => p.studentId !== sid || !removedPlans.has(p.id))
  d.reminders = d.reminders.filter(
    (r) =>
      r.studentId !== sid ||
      (!all &&
        !linkedReminders.has(r.id) &&
        !removed.includes(r.courseId ?? '') &&
        !taskIds.has(r.taskId ?? '')),
  )
  d.dismissed = d.dismissed.filter(
    (k) =>
      !(k.startsWith('risk:' + sid + ':') || k.startsWith('due:' + sid + ':')) ||
      (!all && !taskIds.has(k.split(':').pop()!)),
  )
  if (all) {
    delete d.completed[sid]
    for (const key of Object.keys(d.preferences))
      if (key.startsWith(sid + ':')) delete d.preferences[key]
  } else if (d.completed[sid]) d.completed[sid] = d.completed[sid].filter((t) => !taskIds.has(t))
}
