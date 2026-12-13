import { profileHeaders } from './profile-client.ts'
import type { Data, Mail, Risk, State, Task } from './types.ts'

// Preserve the existing minute heartbeat, but update all views immediately when
// a task enters the seven-day list, triggers a due alert or reaches its deadline.
export function nextWorkspaceTick(tasks: Task[], now: number) {
  let next = Math.min(now + 60_000, new Date(now).setHours(24, 0, 0, 0))
  for (const task of tasks) {
    const due = Date.parse(task.due)
    for (const at of [due - 7 * 86_400_000, due - 48 * 3_600_000, due]) {
      if (at > now && at < next) next = at
    }
  }
  return next
}

const pair = ({ studentId, taskId }: Pick<Risk, 'studentId' | 'taskId'>) =>
  JSON.stringify([studentId, taskId])

// Mirrors the open-task criterion used by the outbox. Accepted receipts can
// remain in history after a task closes and also satisfy a current high risk.
export function previewsMatch(data: Data, risks: Risk[], mail: Mail[]) {
  const graded = new Set(data.grades.map(pair))
  const open = new Set(
    risks
      .filter(
        (r) =>
          r.level === 'High' &&
          !graded.has(pair(r)) &&
          !data.completed[r.studentId]?.includes(r.taskId),
      )
      .map(pair),
  )
  for (const entry of mail) {
    if (!open.delete(pair(entry)) && entry.status !== 'sent') return false
  }
  return open.size === 0
}

// A clock transition can change open risks without changing the workspace
// version. Only the server can reconcile previous attempts and provider receipts.
export async function readUpdatedPreviews(
  snapshot: State,
  risks: Risk[],
  signal: AbortSignal,
  token?: string,
) {
  const response = await fetch('/api/state', {
    method: 'GET',
    cache: 'no-store',
    signal,
    ...(token ? { headers: profileHeaders(token) } : {}),
  })
  if (response.status === 401) throw Error('Profile expired')
  if (!response.ok) throw new Error('Could not refresh risk email previews.')
  const updated: State = await response.json()
  if (
    updated.version !== snapshot.version ||
    updated.ownerName !== snapshot.ownerName ||
    JSON.stringify(updated.data) !== JSON.stringify(snapshot.data)
  ) {
    throw new Error('The workspace changed. Reload to see the latest risk email previews.')
  }
  if (!previewsMatch(snapshot.data, risks, updated.mail)) {
    throw new Error('Risk email previews are still updating.')
  }
  return updated.mail
}
