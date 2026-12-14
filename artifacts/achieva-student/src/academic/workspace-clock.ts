import {
  mailPair as pair,
  openHighRisks,
  previewRestarted,
  reservationExpiresAt,
} from './mail-policy.ts'
import { profileHeaders } from './profile-client.ts'
import type { Data, Mail, Reminder, Risk, State, Task } from './types.ts'

// Preserve the existing minute heartbeat, but update all views immediately when
// a task enters the seven-day list, triggers a due alert or reaches its deadline.
export function nextWorkspaceTick(
  tasks: Task[],
  now: number,
  mail: Mail[] = [],
  reminders: Reminder[] = [],
) {
  let next = Math.min(now + 60_000, new Date(now).setHours(24, 0, 0, 0))
  for (const task of tasks) {
    const due = Date.parse(task.due)
    for (const at of [due - 7 * 86_400_000, due - 48 * 3_600_000, due - 24 * 3_600_000, due]) {
      if (at > now && at < next) next = at
    }
  }
  for (const reminder of reminders) {
    if (reminder.read) continue
    const at = Date.parse(reminder.at)
    if (at > now && at < next) next = at
  }
  for (const entry of mail) {
    if (entry.status === 'sent') continue
    // Waking a review only refreshes its controls. Sending remains a user action.
    const expiry = entry.status === 'queued' ? reservationExpiresAt(entry) : entry.retryAfter
    if (expiry !== undefined && expiry > now && expiry < next) next = expiry
  }
  return next
}

// Mirrors the open-task criterion used by the outbox. Accepted receipts can
// remain in history after a task closes and also satisfy a current high risk.
export function previewsMatch(
  data: Data,
  risks: Risk[],
  mail: Mail[],
  now = Date.now(),
  highSince?: ReadonlyMap<Risk, number>,
) {
  const open = new Map(openHighRisks(data, risks).map((risk) => [pair(risk), highSince?.get(risk)]))
  for (const entry of mail) {
    // Expiring a claim changes its read-time status without a version bump.
    // Force an authenticated, read-only refresh even if every risk pair matches.
    if (entry.status === 'queued' && now >= reservationExpiresAt(entry)) return false
    // A sleeping tab may miss the entire Low interval and wake to the same
    // set of High pairs. Only an unattempted preview starts a new interval.
    const key = pair(entry)
    if (previewRestarted(entry, open.get(key))) return false
    if (!open.delete(key) && entry.status !== 'sent') return false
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
  highSince?: ReadonlyMap<Risk, number>,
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
  if (!previewsMatch(snapshot.data, risks, updated.mail, Date.now(), highSince)) {
    throw new Error('Risk email previews are still updating.')
  }
  return updated.mail
}
