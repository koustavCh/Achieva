import { seedData } from '../src/academic/seed'
import type { Data, State } from '../src/academic/types'
import { captureGradeRisk } from './grade-risk'
import {
  configured,
  deliver,
  reconcile,
  recoverInterrupted,
  visibleMail,
  type Provider,
} from './mail'
import { object, Problem, validate } from './validation'

import { applyChanges } from './changes'
import {
  bytes,
  conflict,
  maxBytes,
  readStored,
  writeStored,
  storageUsed,
  type Database,
  type Snapshot,
} from './storage'

export type ApiEnv = Provider & { DB: Database }

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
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
  let row = await readStored(env.DB, owner)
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
    row = await readStored(env.DB, owner)
    if (!row) throw new Problem(conflict, 409)
  }
  recoverInterrupted(row.mail)
  return row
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
    let usedBytes: number
    if (request.method === 'GET') {
      // A removed secret must not prevent unrelated edits after reloading.
      if (!emailConfigured) state.data.emailEnabled = false
      // Refresh time-dependent previews without sending mail on a read.
      state.mail = reconcile(state.data, state.mail, false)
      usedBytes = storageUsed(state)
    } else {
      if (Number(request.headers.get('content-length')) > maxBytes)
        throw new Problem('Update too large.', 413)
      const raw = await request.text()
      if (bytes(raw) > maxBytes) throw new Problem('Update too large.', 413)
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
        if (typeof body.id !== 'string' || !body.id.trim())
          throw new Problem('Missing message ID.', 400)
      } else {
        if ('changes' in body) {
          if ('data' in body) throw new Problem('Specify only one update format.', 400)
          body.data = applyChanges(state.data, body.changes)
        }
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
      usedBytes = await writeStored(env.DB, userId, state)
      const queued = state.mail.filter((m) => m.status === 'queued')
      if (queued.length) {
        await Promise.all(queued.map((m) => deliver(m, env)))
        usedBytes = await writeStored(env.DB, userId, state)
      }
    }
    return Response.json(
      {
        ...state,
        mail: visibleMail(state.mail),
        emailConfigured,
        ownerName,
        storage: { usedBytes, maxBytes },
      } satisfies State,
      { headers },
    )
  } catch (error) {
    const known = error instanceof Problem
    return Response.json(
      {
        error: known ? error.message : 'Workspace temporarily unavailable. Refresh and try again.',
      },
      { status: known ? error.status : 503, headers },
    )
  }
}
