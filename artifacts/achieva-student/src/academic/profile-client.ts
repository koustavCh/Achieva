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
  try {
    sessionStorage.setItem(profileKey, token)
  } catch {
    /* Continue in this tab without refresh persistence. */
  }
}
export function clearProfile() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('ach-')) sessionStorage.removeItem(key)
  } catch {
    /* The in-memory grant is discarded as well. */
  }
}

export const profileHeaders = (token: string) => ({ 'X-Achieva-Profile': token })
export const postHeaders = { 'Content-Type': 'application/json', 'X-Achieva-Client': '1' }
export async function signOut(token: string) {
  const response = await fetch('/api/logout', {
    method: 'POST',
    headers: { ...profileHeaders(token), ...postHeaders },
    body: '{}',
    keepalive: true,
  })
  if (!response.ok && response.status !== 401) throw Error('Could not sign out. Please try again.')
}
