import { taskAlertId } from './task-alert.ts'
import { calculateRisks } from './risk.ts'
import type { Data, Risk } from './types.ts'
import type { WorkspaceUpdate } from './workspace-update.ts'

const key = (risk: Risk) => taskAlertId('risk', risk.studentId, risk.taskId)

// Previously posted grades can become eligible at their deadlines while a tab
// is asleep. Compare each read receipt with the current uninterrupted High
// interval, even if the learner never saw the intervening lower band.
export function riskSnapshot(
  data: Data,
  now: number,
  studentId?: string,
  includePreviewTimes = false,
) {
  const since = data.riskReadAt || includePreviewTimes ? new Map<Risk, number>() : undefined
  const risks = calculateRisks(data, now, since)
  const highSince = includePreviewTimes ? since : undefined
  if (!since || !data.riskReadAt) return { data, risks, highSince }
  const expired = new Set(Object.keys(data.riskReadAt))
  for (const [risk, start] of since) {
    const id = key(risk)
    if (data.riskReadAt[id] >= start) expired.delete(id)
  }
  if (studentId) {
    const own = new Set(risks.filter((r) => r.studentId === studentId).map(key))
    for (const id of expired) if (!own.has(id)) expired.delete(id)
  }
  if (!expired.size) return { data, risks, highSince }
  const current = { ...data, dismissed: data.dismissed.filter((id) => !expired.has(id)) }
  current.riskReadAt = { ...data.riskReadAt }
  for (const id of expired) delete current.riskReadAt[id]
  if (!Object.keys(current.riskReadAt).length) delete current.riskReadAt
  return { data: current, risks, highSince }
}

export function riskIntervals(data: Data, now: number, studentId?: string) {
  const since = new Map<Risk, number>()
  const scoped = studentId
    ? { ...data, students: data.students.filter((s) => s.id === studentId) }
    : data
  calculateRisks(scoped, now, since)
  return new Map([...since].map(([risk, start]) => [key(risk), start]))
}

// Only the server owns timestamps. An edit can change the calculated start of
// the High interval without interrupting it. Preserve the read in that case.
export function reconcileRiskReads(
  before: Data,
  after: Data,
  now: number,
  studentId?: string,
  options: {
    edits?: WorkspaceUpdate['alerts']
    storedReads?: Data['riskReadAt']
    legacyList?: boolean
  } = {},
) {
  const echoed = after.riskReadAt
  delete after.riskReadAt
  if (!after.dismissed.some((id) => id.startsWith('risk:'))) return
  const previous = riskIntervals(before, now, studentId)
  const next = riskIntervals(after, now, studentId)
  const alreadyRead = new Set(before.dismissed)
  // An older tab replaces the whole list. A stale receipt alongside other
  // changes must not dismiss a new High. Allow an explicit, single re-read.
  const displayed = new Map(
    options.edits?.filter((entry) => entry.length === 3).map(([id, , start]) => [id, start]),
  )
  const incoming = !options.edits && options.storedReads && new Set(after.dismissed)
  const singleRead =
    incoming &&
    incoming.size === alreadyRead.size + 1 &&
    before.dismissed.every((id) => incoming.has(id))
  const receipts: Record<string, number> = {}
  after.dismissed = after.dismissed.filter((id) => {
    if (!id.startsWith('risk:')) return true
    const stamp = before.riskReadAt?.[id]
    const start = next.get(id)
    if (!alreadyRead.has(id)) {
      if (displayed.has(id) && displayed.get(id) !== previous.get(id)) return false
      if (options.legacyList && start === undefined) return false
      if (
        incoming &&
        options.storedReads?.[id] !== undefined &&
        (!singleRead || start === undefined || echoed?.[id] !== undefined)
      )
        return false
    }
    if (alreadyRead.has(id) && previous.has(id) !== next.has(id)) return false
    if (start !== undefined) receipts[id] = stamp !== undefined && stamp >= start ? stamp : now
    else if (studentId && stamp !== undefined) receipts[id] = stamp
    return true
  })
  if (Object.keys(receipts).length) after.riskReadAt = receipts
}
