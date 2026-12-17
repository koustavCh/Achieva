import { profileHeaders } from './profile-client.ts'
import type { Profile, State } from './types.ts'

export type Notice = string | { text: string; version: number; studentId?: string }

// A successful save describes one revision in one view. A newer sync may
// reverse the action, and another preview may be for a different learner.
export function currentNotice(notice: Notice, version?: number, studentId?: string) {
  if (typeof notice === 'string') return notice
  return notice.version === version && notice.studentId === studentId ? notice.text : ''
}

// Tabs share a hint, never a session, profile, version, or student data. Each
// listener must read its own authenticated snapshot. Polling covers devices.
const channelName = 'achieva-workspace-changed'
export function announceWorkspaceSave() {
  try {
    const channel = new BroadcastChannel(channelName)
    channel.postMessage('saved')
    channel.close()
  } catch {
    // Some browsers disable BroadcastChannel. Focus and polling still work.
  }
}

type Options = {
  token: string
  profile: Profile
  version: number
  editing: () => boolean
  mailStatus?: (response: Response) => void
  apply: (updated: State) => void
  expired: (status: number) => void
  unavailable: () => void
}

export function watchWorkspaceUpdates(options: Options) {
  let channel: BroadcastChannel | undefined
  let timer: number
  let stopped = false
  let checking = false
  let again = false
  let warned = false
  const controller = new AbortController()
  const { signal } = controller
  const schedule = (delay: number) => {
    window.clearTimeout(timer)
    if (!stopped && !document.hidden) timer = window.setTimeout(check, delay)
  }
  function wake() {
    if (checking) again = true
    else schedule(100)
  }
  async function check() {
    if (stopped || checking || document.hidden) return
    const editing = options.editing()
    const mailStatus = options.profile.role === 'instructor' ? options.mailStatus : undefined
    if (editing && !mailStatus) return schedule(1500)
    checking = true
    try {
      const query = editing ? 'mailStatus=1' : 'since=' + options.version
      const response = await fetch('/api/state?' + query, {
        headers: profileHeaders(options.token),
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      })
      if (stopped) return
      if (response.status === 401 || response.status === 403) return options.expired(response.status)
      if (!response.ok) throw Error()
      if (response.status === 204) {
        mailStatus?.(response)
        warned = false
        return
      }
      const next: State = await response.json()
      if (stopped || document.hidden) return
      // Preview is still an instructor grant. A student grant must stay pinned
      // to its single learner even if the roster changes in another window.
      const { role, studentId, expiresAt } = options.profile
      if (
        next.profile?.role !== role ||
        next.profile.studentId !== studentId ||
        next.profile.expiresAt !== expiresAt ||
        !Number.isSafeInteger(next.version) ||
        (role === 'student' &&
          (next.data.students.length !== 1 ||
            next.data.students[0].id !== studentId ||
            next.mail.length !== 0))
      )
        throw Error()
      if (editing || next.version <= options.version) return
      if (options.editing()) {
        again = true
        return
      }
      warned = false
      options.apply(next)
    } catch {
      if (!stopped && !warned) {
        warned = true
        options.unavailable()
      }
    } finally {
      checking = false
      schedule(again ? 300 : 20_000)
      again = false
    }
  }

  try {
    channel = new BroadcastChannel(channelName)
    channel.onmessage = wake
  } catch {
    // The channel is only a latency optimization.
  }
  window.addEventListener('focus', wake)
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', wake)
  wake()
  return () => {
    stopped = true
    controller.abort()
    window.clearTimeout(timer)
    channel?.close()
    window.removeEventListener('focus', wake)
    window.removeEventListener('online', wake)
    document.removeEventListener('visibilitychange', wake)
  }
}
