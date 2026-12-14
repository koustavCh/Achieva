import { profileHeaders } from './profile-client.ts'
import type { State } from './types.ts'

export class WorkspaceTimeout extends Error {
  constructor() {
    super('The workspace took too long to respond. Check your connection and try again.')
  }
}

// Bound headers and JSON together. A response arriving after the deadline
// must never reach the caller, even if the transport ignores cancellation.
export async function workspaceRequest(
  path: string,
  options: RequestInit,
  controller = new AbortController(),
) {
  const { signal } = controller
  const timer = setTimeout(
    () => controller.abort(new WorkspaceTimeout()),
    options.method ? 20_000 : 12_000,
  )
  let cancel!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    signal.throwIfAborted()
    const res = await Promise.race([fetch(path, { ...options, signal }), cancelled])
    const skip =
      res.status === 401 ||
      (res.status === 409 && path !== '/api/test-delivery') ||
      (!options.method && !res.ok)
    const body = skip ? undefined : await Promise.race([res.json(), cancelled])
    return { res, body }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}

export async function readWorkspace(
  token: string,
  previous?: State,
  controller?: AbortController,
): Promise<State | 401 | 403> {
  const { res, body } = await workspaceRequest(
    '/api/state',
    { cache: 'no-store', headers: profileHeaders(token) },
    controller,
  )
  if (res.status === 401 || res.status === 403) return res.status
  if (!res.ok || !currentWorkspace(body, previous))
    throw Error('The workspace could not be loaded. Please retry.')
  return body
}

export function currentWorkspace(next: State, previous?: State) {
  const profile = next?.profile
  return (
    Number.isSafeInteger(next?.version) &&
    next.version >= (previous?.version ?? 1) &&
    Array.isArray(next.data?.students) &&
    Array.isArray(next.mail) &&
    profile?.expiresAt > Date.now() &&
    (!previous ||
      (profile.role === previous.profile.role &&
        profile.studentId === previous.profile.studentId &&
        profile.expiresAt === previous.profile.expiresAt)) &&
    (profile.role === 'instructor' ||
      (profile.role === 'student' &&
        next.data.students.length === 1 &&
        next.data.students[0].id === profile.studentId &&
        !next.emailConfigured &&
        next.mail.length === 0))
  )
}
