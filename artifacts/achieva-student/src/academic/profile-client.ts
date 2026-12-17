import { boundedRequest } from './bounded-request.ts'
import type { Profile, View } from './types.ts'

const listSessionKey = 'ach-list-session'
let listSession = ''

// Session storage keeps the two example profiles independent in separate tabs.
// Only the server can determine the role and student attached to this value.
export const profileKey = 'ach-profile-grant'
export function storedProfile() {
  try {
    return sessionStorage.getItem(profileKey) || ''
  } catch {
    return ''
  }
}
export function rememberProfile(token: string) {
  // A new login can have the same role, learner and expiry as an earlier one.
  // Use an independent public identifier for history, never the profile grant.
  listSession = crypto.getRandomValues(new Uint32Array(4)).join('-')
  try {
    sessionStorage.setItem(profileKey, token)
    sessionStorage.setItem(listSessionKey, listSession)
  } catch {
    /* Continue in this tab without refresh persistence. */
  }
}

// Preserve a list across reloads and Back only within this login and view.
// Sessions from before list IDs were introduced still have a role and expiry.
export function listViewer(profile: Profile, view: View, studentId?: string) {
  let session = listSession
  if (!session) {
    try {
      session = sessionStorage.getItem(listSessionKey) || ''
    } catch {
      // In-memory logins retain their identifier even with storage disabled.
    }
  }
  const learner = view === 'student' ? studentId : null
  return view + '-' + JSON.stringify([profile.role, profile.expiresAt, session, learner])
}

export function clearProfile() {
  listSession = ''
  try {
    // Remove the grant first, even if enumerating the other keys fails.
    sessionStorage.removeItem(profileKey)
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('ach-')) sessionStorage.removeItem(key)
  } catch {
    /* The in-memory grant is discarded as well. */
  }
}

export const profileHeaders = (token: string) => ({ 'X-Achieva-Profile': token })
export const postHeaders = { 'Content-Type': 'application/json', 'X-Achieva-Client': '1' }
export async function signOut(token: string) {
  const { res, body } = await boundedRequest(
    '/api/logout',
    {
      method: 'POST',
      headers: { ...profileHeaders(token), ...postHeaders },
      body: '{}',
      keepalive: true,
      redirect: 'error',
    },
    { skipBody: (response) => !response.ok },
  )
  if (res.status !== 401 && (!res.ok || body?.ok !== true))
    throw Error('Server sign-out could not be confirmed.')
}
