import { riskIntervals } from './risk-reads.ts'
import type { Data, Grade } from './types.ts'

type GradeEdit = [studentId: string, taskId: string, points: number | null]
type AlertEdit = [id: string, read: boolean, highSince?: number]
export type WorkspaceUpdate = {
  fields: Partial<Omit<Data, 'grades'>>
  grades: GradeEdit[]
  alerts?: AlertEdit[]
}
const key = (g: Grade) => JSON.stringify([g.studentId, g.taskId])

// Object field order and absent optional values are not edits. Collection
// order is meaningful. Compare the same JSON data on both sides of a save.
export function sameRecords(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left))
    return Array.isArray(right) && left.length === right.length &&
      left.every((v, i) => sameRecords(v, right[i]))
  if (Array.isArray(right)) return false
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  for (const k of Object.keys(a)) {
    if (!sameRecords(a[k], Object.hasOwn(b, k) ? b[k] : undefined)) return false
  }
  return Object.keys(b).every((k) => b[k] === undefined || Object.hasOwn(a, k))
}

// Only changed collections and grade pairs travel to the server. Unchanged
// grades and all historical predictions stay on the server during an edit.
export function workspaceUpdate(
  before: Data,
  after: Data,
  displayedAt = Date.now(),
): WorkspaceUpdate {
  const fields: WorkspaceUpdate['fields'] = { emailEnabled: after.emailEnabled }
  for (const name of [
    'courses',
    'students',
    'tasks',
    'plans',
    'reminders',
    'completed',
    'preferences',
    'mailTemplate',
    'mailManual',
    'mailCourses',
  ] as const) {
    if (!sameRecords(before[name], after[name]))
      Object.assign(fields, { [name]: after[name] })
  }
  const prior = new Map(before.grades.map((g) => [key(g), g]))
  const grades: GradeEdit[] = []
  for (const grade of after.grades) {
    const pair = key(grade)
    if (prior.get(pair)?.points !== grade.points)
      grades.push([grade.studentId, grade.taskId, grade.points])
    prior.delete(pair)
  }
  for (const g of prior.values()) grades.push([g.studentId, g.taskId, null])
  // A risk can leave High between the click and the save without a version
  // change. Replaying the whole read list would revive unrelated, expired reads.
  const alerts: AlertEdit[] = []
  const priorReads = new Set(before.dismissed)
  let periods: Map<string, number> | undefined
  for (const id of after.dismissed ?? []) {
    if (priorReads.delete(id)) continue
    // Identify the High period shown in the tab, never the time of a click.
    // The server verifies this against the saved grades and timestamps the read.
    if (id.startsWith('risk:')) periods ??= riskIntervals(before, displayedAt)
    const start = periods?.get(id)
    alerts.push(start === undefined ? [id, true] : [id, true, start])
  }
  for (const id of priorReads) alerts.push([id, false])
  return alerts.length ? { fields, grades, alerts } : { fields, grades }
}

// emailEnabled travels on every patch, even if no setting was changed.
export function emptyUpdate(before: Data, { fields, grades, alerts }: WorkspaceUpdate) {
  return (
    !grades.length &&
    !alerts?.length &&
    fields.emailEnabled === before.emailEnabled &&
    Object.keys(fields).every((key) => key === 'emailEnabled')
  )
}
