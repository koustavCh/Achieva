import { removePlans } from './plan-actions.ts'
import type { Data } from './types.ts'

export function dropEnrollment(d: Data, sid: string, removed: string[], all = false) {
  const taskIds = new Set(d.tasks.filter((t) => removed.includes(t.courseId)).map((t) => t.id))
  d.grades = d.grades.filter((g) => g.studentId !== sid || (!all && !taskIds.has(g.taskId)))
  removePlans(d, sid, (p) => all || removed.includes(p.courseId) || taskIds.has(p.taskId ?? ''))
  d.reminders = d.reminders.filter(
    (r) =>
      r.studentId !== sid ||
      (!all && !removed.includes(r.courseId ?? '') && !taskIds.has(r.taskId ?? '')),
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
  } else {
    for (const cid of removed) {
      delete d.preferences[sid + ':circle:' + cid]
      delete d.preferences[sid + ':favorite:' + cid]
    }
    if (d.completed[sid]) d.completed[sid] = d.completed[sid].filter((t) => !taskIds.has(t))
  }
}
