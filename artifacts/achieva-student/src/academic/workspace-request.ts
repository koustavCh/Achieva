import { profileHeaders } from './profile-client.ts'
import type { State } from './types.ts'
import { boundedRequest } from './bounded-request.ts'
export { WorkspaceTimeout } from './bounded-request.ts'

export function workspaceRequest(
  path: string,
  options: RequestInit,
  controller?: AbortController,
) {
  return boundedRequest(path, options, {
    controller,
    skipBody: (res) =>
      res.status === 401 ||
      (res.status === 409 && path !== '/api/test-delivery') ||
      (!options.method && !res.ok),
  })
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
