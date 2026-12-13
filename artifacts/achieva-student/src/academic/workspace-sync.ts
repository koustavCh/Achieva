import { profileHeaders } from './profile-client.ts'
import type { State } from './types.ts'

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
  version: number
  editing: () => boolean
  apply: (updated: State) => void
  expired: () => void
  unavailable: () => void
}

export function watchInstructorUpdates(options: Options) {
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
    if (options.editing()) return schedule(1500)
    checking = true
    try {
      const response = await fetch('/api/state?since=' + options.version, {
        headers: profileHeaders(options.token),
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      })
      if (stopped) return
      if (response.status === 401 || response.status === 403) return options.expired()
      if (!response.ok) throw Error()
      if (response.status === 204) {
        warned = false
        return
      }
      const next: State = await response.json()
      if (stopped || document.hidden) return
      if (next.profile?.role !== 'instructor' || !Number.isSafeInteger(next.version)) throw Error()
      if (next.version <= options.version) return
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
