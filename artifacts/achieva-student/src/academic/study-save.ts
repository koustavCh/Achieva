import { profileHeaders } from './profile-client.ts'
import type { State } from './types.ts'
import type { WorkspaceUpdate } from './workspace-update.ts'

// Recovery is restricted to study records. A readback cannot confirm delivery,
// consent, roster edits or another instructor operation.
export function isStudySave({ fields, grades, alerts }: WorkspaceUpdate) {
  return (
    !grades.length &&
    Object.keys(fields).every((key) =>
      ['reminders', 'plans', 'completed', 'emailEnabled'].includes(key),
    ) &&
    !!(fields.reminders || fields.plans || fields.completed || alerts?.length)
  )
}

// A response can disappear after commit. Verify the requested state in the
// next revision under the original grant, never just a higher version number.
export function matchesStudySave(previous: State, changes: WorkspaceUpdate, latest: State) {
  const { role, studentId, expiresAt } = previous.profile
  if (
    !isStudySave(changes) ||
    latest.version !== previous.version + 1 ||
    latest.profile?.role !== role ||
    latest.profile.studentId !== studentId ||
    latest.profile.expiresAt !== expiresAt ||
    expiresAt <= Date.now() ||
    (role === 'student' &&
      (latest.data.students.length !== 1 ||
        latest.data.students[0].id !== studentId ||
        latest.mail.length ||
        latest.emailConfigured))
  )
    return false

  const { fields, alerts } = changes
  const data = latest.data
  // A roster removal or a changed deadline can also clear reminders and read flags.
  for (const key of ['students', 'courses', 'tasks', 'grades'] as const) {
    if (JSON.stringify(previous.data[key]) !== JSON.stringify(data[key])) return false
  }
  for (const key of ['reminders', 'completed'] as const) {
    if (JSON.stringify(fields[key] ?? previous.data[key]) !== JSON.stringify(data[key]))
      return false
  }
  const plans = fields.plans ?? previous.data.plans
  const prior = new Map(previous.data.plans.map((p) => [p.id, p]))
  if (
    plans.length !== data.plans.length ||
    plans.some((plan, i) => {
      const saved = data.plans[i]
      // Only a newly completed plan receives a server-assigned completion time.
      if (plan.done && !prior.get(plan.id)?.done && saved.completedAt) {
        return JSON.stringify({ ...plan, completedAt: saved.completedAt }) !== JSON.stringify(saved)
      }
      return JSON.stringify(plan) !== JSON.stringify(saved)
    })
  )
    return false
  const reads = new Set(data.dismissed)
  return !alerts || alerts.every(([key, read]) => reads.has(key) === read)
}

export async function checkStudySave(token: string, previous: State, changes: WorkspaceUpdate) {
  try {
    const res = await fetch('/api/state', {
      headers: profileHeaders(token),
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
    if (res.status === 401 || res.status === 403) return res.status
    if (!res.ok) return
    const latest: State = await res.json()
    if (matchesStudySave(previous, changes, latest)) return latest
  } catch {
    // An unreachable server leaves the outcome unknown. Never replay the write.
  }
  return undefined
}
