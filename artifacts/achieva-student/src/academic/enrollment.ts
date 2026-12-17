import { taskAlertId } from './task-alert.ts'
import { removePlans } from './plan-actions.ts'
import type { Data } from './types.ts'

// Neither identifier is safe to split on ":" or match by suffix.
export function clearTaskReads(d: Data, students: string[], tasks: Iterable<string>) {
  if (!d.dismissed.length || !students.length) return
  const dismissed = new Set(d.dismissed)
  for (const tid of tasks) {
    for (const sid of students) {
      dismissed.delete(taskAlertId('risk', sid, tid))
      dismissed.delete(taskAlertId('due', sid, tid))
    }
  }
  d.dismissed = d.dismissed.filter((key) => dismissed.has(key))
}

// A previous version could leave a read receipt behind after withdrawal.
export function resetEnrollment(d: Data, sid: string, courses: string[]) {
  if (!courses.length) return
  for (const cid of courses) {
    delete d.preferences[sid + ':circle:' + cid]
    delete d.preferences[sid + ':favorite:' + cid]
  }
  if (d.dismissed.length)
    clearTaskReads(
      d,
      [sid],
      d.tasks.filter((t) => courses.includes(t.courseId)).map((t) => t.id),
    )
}

export function dropEnrollment(d: Data, sid: string, removed: string[], all = false) {
  const taskIds = new Set(d.tasks.filter((t) => removed.includes(t.courseId)).map((t) => t.id))
  d.grades = d.grades.filter((g) => g.studentId !== sid || (!all && !taskIds.has(g.taskId)))
  removePlans(
    d,
    sid,
    (p) => all || removed.includes(p.courseId) || taskIds.has(p.taskId ?? ''),
    taskIds,
  )
  d.reminders = d.reminders.filter(
    (r) =>
      r.studentId !== sid ||
      (!all && !removed.includes(r.courseId ?? '') && !taskIds.has(r.taskId ?? '')),
  )
  clearTaskReads(d, [sid], all ? d.tasks.map((t) => t.id) : taskIds)
  if (all) {
    delete d.completed[sid]
    // Legacy learner IDs can be prefixes of other IDs. Keep those learners'
    // preferences even when an older field is no longer recognized here.
    const others = d.students?.filter((s) => s.id.startsWith(sid + ':')) ?? []
    for (const key of Object.keys(d.preferences)) {
      if (key.startsWith(sid + ':') && !others.some((s) => key.startsWith(s.id + ':')))
        delete d.preferences[key]
    }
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
    resetEnrollment(d, sid, [cid])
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
