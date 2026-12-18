import type { Database } from './storage'
import type { ApiEnv } from './api'
import { object, Problem, validEmail } from './validation'
import { payloadDigest } from './mail-payload'
import { assertMailReady, recordMailLimit } from './mail-backoff'
import { normalizedEmail } from '../src/academic/student-email'

export type TeamEnv = {
  DB: Database
  TEAM_MEMBERS?: string
  TEAM_SECRET?: string
  TEAM_HOSTNAME?: string
  RESEND_API_KEY?: string
  RESEND_INBOX_API_KEY?: string
}
type Member = { email: string; owner_id: string; alias_id: string }
type FieldBag = Record<string, unknown>
type Later = (work: Promise<void>) => void
const text = new TextEncoder()
const hex = (a: Uint8Array) => Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('')
const random = (length: number) => hex(crypto.getRandomValues(new Uint8Array(length)))
const hour = 3600000
const codeLife = 15 * 60000
const noSession = () => new Problem('Please sign in to Achieva again.', 401)
const unavailable = () => new Problem('Team access is temporarily unavailable.', 503)
const badLogin = () => new Problem('Check your user ID and password and try again.', 401)
const badCode = () => new Problem('Check your code or request a new one.', 400)
export const protectedHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}
export const answer = (data: object) => Response.json(data, { headers: protectedHeaders })
export function configuredMembers(env: TeamEnv) {
  if (!env.DB || !env.TEAM_SECRET || env.TEAM_SECRET.length < 32 || !env.TEAM_MEMBERS)
    throw unavailable()
  const addresses = env.TEAM_MEMBERS.split(',').map(normalizedEmail)
  if (addresses.some((e) => !validEmail(e) || !/@(?:[a-z0-9-]+\.)*rutgers\.edu$/.test(e)))
    throw unavailable()
  return new Set(addresses)
}

// No user identifiers or reset codes in logs. Credentials contain 192 random bits.
// An independent server secret keys database verifiers, including low-entropy PINs.
async function mac(env: TeamEnv, ...parts: string[]) {
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(env.TEAM_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(JSON.stringify(parts)))),
  )
}
export async function fields(request: Request): Promise<FieldBag> {
  if (Number(request.headers.get('content-length')) > 2048)
    throw new Problem('Request too large.', 413)
  let buffer = ''
  const reader = request.body?.getReader()
  if (reader) {
    const decoder = new TextDecoder()
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 2048) {
        void reader.cancel().catch(() => {})
        throw new Problem('Request too large.', 413)
      }
      buffer += decoder.decode(value, { stream: true })
    }
    buffer += decoder.decode()
  }
  try {
    const data: unknown = JSON.parse(buffer)
    if (object(data)) return data
  } catch {
    /* Do not echo input. */
  }
  throw new Problem('Invalid request.', 400)
}
async function limited(env: TeamEnv, name: string, id: string, window: number, limit: number) {
  const now = Date.now()
  const expires = Math.floor(now / window) * window + window
  const bucket = await mac(env, name, id, String(expires))
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM team_throttle WHERE expires_at<=?').bind(now),
    env.DB.prepare(
      'INSERT INTO team_throttle(bucket,hits,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<?',
    ).bind(bucket, expires, limit),
  ])
  return results[1].meta.changes !== 1
}
async function verifyMail(env: TeamEnv, email: string) {
  if (!configuredMembers(env).has(email)) return
  await assertMailReady(env.DB)
  // A rolling, per-mailbox lease covers concurrent submissions, including
  // across a clock-hour boundary. Leave the actual challenge untouched.
  const lease = await mac(env, 'code-in-flight', email)
  const now = Date.now()
  const until = now + 60000
  const reserved = await env.DB.prepare(
    `INSERT INTO team_throttle(bucket,hits,expires_at)
     SELECT ?,1,? WHERE NOT EXISTS (
       SELECT 1 FROM team_members WHERE email=? AND issued_at>?
     ) ON CONFLICT(bucket) DO UPDATE SET expires_at=excluded.expires_at
       WHERE team_throttle.expires_at<=?`,
  )
    .bind(lease, until, email, now - 60000, now)
    .run()
  if (reserved.meta.changes !== 1) return
  const release = env.DB.prepare('DELETE FROM team_throttle WHERE bucket=? AND expires_at=?').bind(
    lease,
    until,
  )
  // Charge actual provider attempts, never requests skipped during cooldown.
  // A full hour must not impose a new cooldown on the following hour.
  if (await limited(env, 'send-code', email, hour, 4)) {
    await release.run()
    return
  }
  let bits: number
  do {
    bits = crypto.getRandomValues(new Uint32Array(1))[0]
  } while (bits >= 4200000000)
  const code = String(bits % 100000000).padStart(8, '0')
  const proof = await mac(env, 'activation', email, code)
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + env.RESEND_API_KEY,
      'Content-Type': 'application/json',
      'User-Agent': 'Achieva-Team/1.0',
      'Idempotency-Key': 'activation/' + (await mac(env, 'submission', email, String(now))),
    },
    body: JSON.stringify({
      from: 'Achieva Team <team-access@notify.myachieva.me>',
      to: [email],
      subject: 'Your Achieva team access code',
      text:
        'Enter ' +
        code +
        ' at https://' +
        env.TEAM_HOSTNAME +
        ' to activate or recover both testing profiles. It expires in 15 minutes. Never share this code. If you did not request it, ignore this message. Your passwords stay unchanged.',
    }),
  })
  if (!res.ok) {
    void res.body?.cancel().catch(() => {})
    if (res.status === 429) await recordMailLimit(env.DB, res)
    throw unavailable()
  }
  const receipt: unknown = await res.json().catch(() => null)
  if (!object(receipt) || typeof receipt.id !== 'string' || !receipt.id.trim()) throw unavailable()
  // Only a confirmed send can replace the code and reset its attempt budget.
  // An expired lease cannot supersede a newer request. On failure the lease
  // expires by itself and the old code keeps its original expiry and attempts.
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO team_members(email,owner_id,alias_id,issued_at,challenge,attempts)
       SELECT ?,?,?,?,?,0 WHERE EXISTS (
         SELECT 1 FROM team_throttle WHERE bucket=? AND expires_at=? AND expires_at>?
       ) ON CONFLICT(email) DO UPDATE SET issued_at=excluded.issued_at,
         challenge=excluded.challenge,attempts=0`,
    ).bind(email, random(16), random(16), now, proof, lease, until, Date.now()),
    release,
  ])
  if (results[0].meta.changes !== 1) throw unavailable()
}
async function activate(env: TeamEnv, data: FieldBag, email: string) {
  if (
    !configuredMembers(env).has(email) ||
    typeof data.code !== 'string' ||
    !/^[0-9]{8}$/.test(data.code)
  )
    throw badCode()
  const proof = await mac(env, 'activation', email, data.code)
  const instructor = random(24),
    student = random(24)
  const ih = await mac(env, 'password', 'instructor', instructor)
  const sh = await mac(env, 'password', 'student', student)
  const cutoff = Date.now() - codeLife
  // One transaction spends a correct code once, or charges a wrong attempt.
  // Only the winner can revoke the previous sessions for this identity.
  const results = await env.DB.batch([
    env.DB.prepare(
      'UPDATE team_members SET attempts=attempts+1 WHERE email=? AND issued_at>? AND attempts<5 AND challenge<>?',
    ).bind(email, cutoff, proof),
    env.DB.prepare(
      `UPDATE team_members SET instructor_hash=?,student_hash=?,challenge=NULL
      WHERE email=? AND issued_at>? AND attempts<5 AND challenge=?`,
    ).bind(ih, sh, email, cutoff, proof),
    env.DB.prepare(
      'DELETE FROM profile_sessions WHERE owner_id IN (SELECT owner_id FROM team_members WHERE email=? AND instructor_hash=?)',
    ).bind(email, ih),
  ])
  if (results[1].meta.changes !== 1) throw badCode()
  return answer({ ok: true, instructor, student })
}
export async function access(request: Request, env: TeamEnv, path: string, later?: Later) {
  const members = configuredMembers(env)
  if (request.method !== 'POST') throw new Problem('Unsupported method.', 405)
  const ip = request.headers.get('CF-Connecting-IP') || 'shared'
  if (await limited(env, path, ip, 60000, path === '/api/login' ? 40 : 15))
    throw new Problem('Too many attempts. Wait a minute.', 429)
  const data = await fields(request)
  if (path === '/api/login') {
    const role = typeof data.userId === 'string' ? data.userId.trim().toLowerCase() : ''
    if (
      (role !== 'student' && role !== 'instructor') ||
      typeof data.password !== 'string' ||
      !/^[a-f0-9]{48}$/.test(data.password)
    )
      throw badLogin()
    const column = role === 'instructor' ? 'instructor_hash' : 'student_hash'
    const digest = await mac(env, 'password', role, data.password)
    const member = (await env.DB.prepare(
      'SELECT owner_id,email,alias_id FROM team_members WHERE ' + column + '=?',
    )
      .bind(digest)
      .first()) as Member | null
    if (!member || !members.has(member.email)) throw badLogin()
    return { member, role, digest, column } as const
  }
  const email = typeof data.email === 'string' ? normalizedEmail(data.email) : ''
  if (path === '/api/team/activate') return activate(env, data, email)
  if (!env.RESEND_API_KEY?.trim()) throw unavailable()
  // Respond independently of the invite list and the provider's response.
  const work = verifyMail(env, email).catch(() => {
    console.warn('Team activation delivery could not be confirmed.')
  })
  if (later) later(work)
  else await work
  return answer({ ok: true })
}
export async function identify(request: Request, env: TeamEnv) {
  const members = configuredMembers(env)
  const token = request.headers.get('X-Achieva-Profile')
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw noSession()
  const row = (await env.DB.prepare(
    `SELECT m.email,m.owner_id,m.alias_id FROM team_members m
    JOIN profile_sessions s ON s.owner_id=m.owner_id WHERE s.token_hash=? AND s.expires_at>?`,
  )
    .bind(await payloadDigest(token), Date.now())
    .first()) as Member | null
  if (!row || !members.has(row.email)) throw noSession()
  return row
}
export function forMember(env: TeamEnv, member: Member): ApiEnv {
  return {
    DB: env.DB,
    TEAM_RECIPIENT: member.email,
    ACHIEVA_TEST_TO: member.email,
    ALERT_FROM: 'Achieva <team-' + member.alias_id + '@notify.myachieva.me>',
    ACHIEVA_INBOX_OWNER: member.owner_id,
    RESEND_API_KEY: env.RESEND_API_KEY,
    RESEND_INBOX_API_KEY: env.RESEND_INBOX_API_KEY,
  }
}
export async function issue(
  env: TeamEnv,
  result: Exclude<Awaited<ReturnType<typeof access>>, Response>,
) {
  const { role, member, column, digest } = result
  const studentId = role === 'student' ? 'team-student' : ''
  const token = random(32)
  const now = Date.now(),
    expiresAt = now + 8 * 3600000
  const rows = await env.DB.batch([
    env.DB.prepare('DELETE FROM profile_sessions WHERE expires_at<=?').bind(now),
    env.DB.prepare(
      `INSERT INTO profile_sessions(owner_id,token_hash,role,student_id,expires_at)
      SELECT owner_id,?,?,?,? FROM team_members WHERE owner_id=? AND ${column}=?`,
    ).bind(await payloadDigest(token), role, studentId, expiresAt, member.owner_id, digest),
  ])
  if (rows[1].meta.changes !== 1) throw badLogin()
  return answer({ token, profile: { role, studentId, expiresAt } })
}
