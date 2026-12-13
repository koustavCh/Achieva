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

export function changeEnrollment(
  d: Data,
  cid: string,
  add: string[],
  remove: string[],
  includePast: boolean,
  now: string,
) {
  const section = d.courses.find((c) => c.id === cid)
  if (!section || section.archived) throw Error('Choose an active section.')
  const students = new Map(d.students.map((s) => [s.id, s]))
  const adding = new Set(add),
    dropping = new Set(remove)
  for (const id of adding)
    if (!students.has(id) || students.get(id)!.courseIds.includes(cid) || dropping.has(id))
      throw Error('Review the enrollment list.')
  for (const id of dropping) {
    const s = students.get(id)
    if (!s?.courseIds.includes(cid) || s.courseIds.length < 2)
      throw Error('Enroll the student in another course first.')
  }
  for (const sid of adding) {
    const s = students.get(sid)!
    s.courseIds.push(cid)
    if (!includePast) s.enrolledAt = { ...s.enrolledAt, [cid]: now }
    else if (s.enrolledAt) delete s.enrolledAt[cid]
    delete d.preferences[sid + ':circle:' + cid]
    delete d.preferences[sid + ':favorite:' + cid]
  }
  for (const sid of dropping) {
    const s = students.get(sid)!
    dropEnrollment(d, sid, [cid])
    s.courseIds = s.courseIds.filter((k) => k !== cid)
    if (s.enrolledAt) {
      delete s.enrolledAt[cid]
      if (!Object.keys(s.enrolledAt).length) delete s.enrolledAt
    }
  }
}
