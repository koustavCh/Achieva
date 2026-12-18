import type { View, Profile } from '../src/academic/types'
import type { Database } from './storage'
import { object, Problem } from './validation'

export interface ProfileEnv {
  DB: Database
  ACHIEVA_INSTRUCTOR_HASH?: string
  ACHIEVA_STUDENT_HASH?: string
}

const enc = new TextEncoder()
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
const digest = async (token: string) =>
  hex(await crypto.subtle.digest('SHA-256', enc.encode(token)))
const sessionDuration = 8 * 60 * 60 * 1000
const invalid = () => new Problem('Check your user ID and password and try again.', 401)

export async function checkLogin(request: Request, env: ProfileEnv): Promise<View> {
  if (Number(request.headers.get('content-length')) > 2048) throw invalid()
  const text = await request.text()
  if (text.length > 2048) throw invalid()
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch {
    throw invalid()
  }
  if (
    !object(input) ||
    typeof input.userId !== 'string' ||
    typeof input.password !== 'string' ||
    input.password.length < 1 ||
    input.password.length > 256
  )
    throw invalid()
  const userId = input.userId.trim().toLowerCase()
  const verifier = userId === 'student' ? env.ACHIEVA_STUDENT_HASH : env.ACHIEVA_INSTRUCTOR_HASH
  if (!verifier || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(verifier))
    throw new Problem('Sample sign-in is unavailable. Please try again later.', 503)
  const [salt, expected] = verifier.split(':')
  const key = await crypto.subtle.importKey('raw', enc.encode(input.password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const value = hex(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 },
      key,
      256,
    ),
  )
  let different = 0
  for (let i = 0; i < expected.length; i++)
    different |= expected.charCodeAt(i) ^ value.charCodeAt(i)
  if (different || (userId !== 'instructor' && userId !== 'student')) throw invalid()
  return userId
}

// A per-tab profile grant is meaningful only with the same authenticated Sites
// owner. The database retains a fingerprint, never the value sent to the tab.
export async function openProfile(db: Database, owner: string, role: View, studentId: string) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
  const now = Date.now()
  const expiresAt = now + sessionDuration
  await db.batch([
    db
      .prepare('DELETE FROM profile_sessions WHERE owner_id = ? AND expires_at <= ?')
      .bind(owner, now),
    db
      .prepare(
        'INSERT INTO profile_sessions (owner_id, token_hash, role, student_id, expires_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(owner, await digest(token), role, studentId, expiresAt),
  ])
  return { token, profile: { role, studentId, expiresAt } }
}

async function fingerprint(request: Request) {
  const token = request.headers.get('X-Achieva-Profile')
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null
  return digest(token)
}
export async function closeProfile(request: Request, db: Database, owner: string) {
  const hash = await fingerprint(request)
  if (hash)
    await db
      .prepare('DELETE FROM profile_sessions WHERE owner_id=? AND token_hash=?')
      .bind(owner, hash)
      .run()
}
export async function requireProfile(
  request: Request,
  db: Database,
  owner: string,
  linkedId = 'st-01',
): Promise<Profile> {
  const hash = await fingerprint(request)
  const row =
    hash &&
    ((await db
      .prepare(
        'SELECT role, student_id AS studentId, expires_at AS expiresAt FROM profile_sessions WHERE owner_id=? AND token_hash=? AND expires_at>?',
      )
      .bind(owner, hash, Date.now())
      .first()) as Profile | null)
  if (
    !row ||
    !(
      (row.role === 'instructor' && row.studentId === '') ||
      (row.role === 'student' && row.studentId === linkedId)
    )
  )
    throw new Problem('Please sign in to Achieva again.', 401)
  return row
}
