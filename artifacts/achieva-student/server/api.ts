import { seedData } from '../src/academic/seed'
import type { Data, Mail, State } from '../src/academic/types'
import { captureGradeRisk } from './grade-risk'
import { configured, deliver, reconcile, recoverInterrupted, visibleMail, type Provider } from './mail'
import { object, Problem, validate } from './validation'

interface Statement {
  bind(...args: (number | string)[]): Statement
  first(): Promise<unknown>
  run(): Promise<{ meta: { changes: number } }>
}
export type ApiEnv = Provider & { DB: { prepare(sql: string): Statement } }

type Snapshot = Pick<State, 'data' | 'mail' | 'version'>
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const conflict = 'This workspace changed. Refresh the page and try again.'
const maxBytes = 1500000

// Risk and due notifications refer to a particular deadline. A read receipt
// from an earlier schedule must not silence the revised deadline.
function reopenRescheduledAlerts(before: Data, after: Data) {
  if (!after.dismissed.length) return
  const previous = new Map(before.tasks.map((task) => [task.id, Date.parse(task.due)]))
  const dismissed = new Set(after.dismissed)
  for (const task of after.tasks) {
    const prior = previous.get(task.id)
    if (prior === undefined || prior === Date.parse(task.due)) continue
    for (const student of after.students) {
      dismissed.delete('due:' + student.id + ':' + task.id)
      dismissed.delete('risk:' + student.id + ':' + task.id)
    }
  }
  after.dismissed = after.dismissed.filter((key) => dismissed.has(key))
}

async function read(env: ApiEnv, owner: string): Promise<Snapshot> {
  const query = () =>
    env.DB.prepare('SELECT version, payload, mail FROM workspaces WHERE owner_id = ?')
      .bind(owner)
      .first() as Promise<{ version: number; payload: string; mail: string } | null>
  let row = await query()
  if (!row) {
    const data = seedData()
    validate(data)
    const mail = reconcile(data, [], false)
    // Concurrent first visits never replace one another's workspace.
    const created = await env.DB.prepare(
      'INSERT OR IGNORE INTO workspaces (owner_id, version, payload, mail) VALUES (?, 1, ?, ?)',
    )
      .bind(owner, JSON.stringify(data), JSON.stringify(mail))
      .run()
    if (created.meta.changes === 1) return { version: 1, data, mail }
    row = await query()
    if (!row) throw new Problem(conflict, 409)
  }
  const mail = JSON.parse(row.mail) as Mail[]
  recoverInterrupted(mail)
  return { version: row.version, data: JSON.parse(row.payload) as Data, mail }
}

async function write(env: ApiEnv, owner: string, state: Snapshot) {
  const payload = JSON.stringify(state.data)
  const mail = JSON.stringify(state.mail)
  // Reserve space for the provider response even when every pending send fails.
  const reserve = state.mail.filter((m) => m.status === 'queued').length * 256
  if (new TextEncoder().encode(payload + mail).length + reserve > maxBytes) {
    throw new Problem(
      'The workspace storage limit has been reached. Reduce the size of the update.',
      413,
    )
  }
  const stored = await env.DB.prepare(
    'UPDATE workspaces SET payload = ?, mail = ?, version = version + 1 WHERE owner_id = ? AND version = ?',
  )
    .bind(payload, mail, owner, state.version)
    .run()
  if (stored.meta.changes !== 1) throw new Problem(conflict, 409)
  state.version += 1
}

// The caller supplies a trusted Sites identity and checks same-origin requests.
// Owner workspaces are independent. The active student is a view within that workspace.
export async function handleApi(
  request: Request,
  env: ApiEnv,
  userId: string,
  ownerName: string,
): Promise<Response> {
  try {
    if (!userId?.trim()) throw new Problem('Sign in to access Achieva.', 401)
    const path = new URL(request.url).pathname
    const retry = path === '/api/retry'
    if (path !== '/api/state' && !retry) throw new Problem('Unknown endpoint.', 404)
    if (retry ? request.method !== 'POST' : !['GET', 'PUT'].includes(request.method)) {
      throw new Problem('Unsupported method.', 405)
    }
    const emailConfigured = configured(env)
    const state = await read(env, userId)
    if (request.method === 'GET') {
      // A removed secret must not prevent unrelated edits after reloading.
      if (!emailConfigured) state.data.emailEnabled = false
      // Refresh time-dependent previews without sending mail on a read.
      state.mail = reconcile(state.data, state.mail, false)
    } else {
      if (Number(request.headers.get('content-length')) > maxBytes)
        throw new Problem('Update too large.', 413)
      const raw = await request.text()
      if (raw.length > maxBytes) throw new Problem('Update too large.', 413)
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        throw new Problem('Invalid JSON.', 400)
      }
      if (!object(body)) throw new Problem('Invalid update.', 400)
      if (body.version !== state.version) throw new Problem(conflict, 409)
      if (state.mail.some((m) => m.status === 'queued'))
        throw new Problem('Email delivery is in progress. Refresh in a moment.', 409)
      const now = Date.now()
      if (retry) {
        if (typeof body.id !== 'string' || !body.id.trim()) throw new Problem('Missing message ID.', 400)
      } else {
        validate(body.data, state.data)
        reopenRescheduledAlerts(state.data, body.data)
        captureGradeRisk(state.data, body.data, now)
        state.data = body.data
        if (!emailConfigured && state.data.emailEnabled) {
          throw new Problem('Configure the email provider before enabling live delivery.')
        }
      }
      state.mail = reconcile(
        state.data,
        state.mail,
        emailConfigured,
        retry ? (body.id as string) : undefined,
        now,
      )
      // Claim the outbox atomically with the data update. Losing writers never send.
      await write(env, userId, state)
      const queued = state.mail.filter((m) => m.status === 'queued')
      if (queued.length) {
        await Promise.all(queued.map((m) => deliver(m, env)))
        await write(env, userId, state)
      }
    }
    return Response.json(
      { ...state, mail: visibleMail(state.mail), emailConfigured, ownerName } satisfies State,
      { headers },
    )
  } catch (error) {
    const known = error instanceof Problem
    return Response.json(
      { error: known ? error.message : 'Workspace temporarily unavailable. Refresh and try again.' },
      { status: known ? error.status : 503, headers },
    )
  }
}
