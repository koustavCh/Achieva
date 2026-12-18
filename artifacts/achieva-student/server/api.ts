import { taskAlertId, upgradeAlertReads } from '../src/academic/task-alert'
import { heldUntil, mailHold } from './mail-backoff'
import { TeamSendLimit, teamSendHold } from './team-mail'
import { inbox, type InboxEnv } from './inbox'
import { reconcileRiskReads, riskSnapshot } from '../src/academic/risk-reads'
import { sameRecords, type WorkspaceUpdate } from '../src/academic/workspace-update'
import { seedData } from '../src/academic/seed'
import type { Data, State } from '../src/academic/types'
import { captureGradeRisk } from './grade-risk'
import {
  configured,
  deliverySetup,
  deferMail,
  testDelivery,
  deliver,
  reconcile,
  recoverInterrupted,
  reservePayload,
  readSelection,
  rememberMailTitles,
  verifiedMail,
  type Provider,
} from './mail'
import { object, Problem, validate } from './validation'

import { checkLogin, openProfile, closeProfile, requireProfile, type ProfileEnv } from './profiles'
import { studentData, applyStudentChanges } from './student-access'
import { applyChanges } from './changes'
import {
  bytes,
  conflict,
  maxBytes,
  readStored,
  writeStored,
  storageUsed,
  type Snapshot,
} from './storage'

export type ApiEnv = Provider & ProfileEnv & InboxEnv

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
// Both profile paths use the server's save time. Edits, older clients and
// unchanged legacy sessions must never replace the original completion date.
function recordPlanCompletions(before: Data, after: Data, now: number) {
  if (before.plans === after.plans) return
  const prior = new Map(before.plans.map((plan) => [plan.id, plan]))
  const stamp = new Date(now).toISOString()
  for (const plan of after.plans) {
    const old = prior.get(plan.id)
    if (old === plan) continue
    const recorded = old?.studentId === plan.studentId && old.done ? old.completedAt : stamp
    if (plan.done && recorded) plan.completedAt = recorded
    else delete plan.completedAt
  }
}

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
      dismissed.delete(taskAlertId('due', student.id, task.id))
      dismissed.delete(taskAlertId('risk', student.id, task.id))
    }
  }
  after.dismissed = after.dismissed.filter((key) => dismissed.has(key))
}

export function initialWorkspace(recipient?: string): Data {
  const data = seedData()
  if (recipient) {
    const linked = data.students.find(s => s.id === 'st-01')!
    linked.id = 'team-student'
    linked.email = recipient
    linked.emailOptIn = false
    delete linked.demo
    for (const group of [data.grades, data.plans, data.reminders])
      for (const row of group) if (row.studentId === 'st-01') row.studentId = linked.id
  }
  validate(data)
  return data
}

export async function read(env: ApiEnv, owner: string): Promise<Snapshot> {
  let row = await readStored(env.DB, owner)
  if (!row) {
    const data = initialWorkspace(env.TEAM_RECIPIENT)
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
  upgradeAlertReads(row.data)
  recoverInterrupted(row.mail)
  return row
}

// The caller supplies the verified identity and checks same-origin requests.
// A profile grant can only narrow the permissions of that owner.
export async function handleApi(
  request: Request,
  env: ApiEnv,
  userId: string,
  ownerName: string,
): Promise<Response> {
  try {
    if (!userId?.trim()) throw new Problem('Sign in to access Achieva.', 401)
    const url = new URL(request.url)
    const path = url.pathname
    if (path === '/api/login' || path === '/api/logout') {
      if (request.method !== 'POST') throw new Problem('Unsupported method.', 405)
      if (path === '/api/logout') {
        await closeProfile(request, env.DB, userId)
        return Response.json({ ok: true }, { headers })
      }
      if (env.TEAM_RECIPIENT) throw new Problem('Use team sign-in.', 403)
      const role = await checkLogin(request, env)
      const sid = role === 'student' ? 'st-01' : ''
      if (sid) studentData((await read(env, userId)).data, sid)
      const grant = await openProfile(env.DB, userId, role, sid)
      return Response.json(grant, { headers })
    }
    const profile = await requireProfile(request, env.DB, userId, env.TEAM_RECIPIENT ? 'team-student' : 'st-01')
    const studentId = profile.studentId
    const signedInEmail = env.TEAM_RECIPIENT ?? request.headers.get('oai-authenticated-user-email')
    if (path === '/api/inbox' || path.startsWith('/api/inbox/')) {
      if (profile.role !== 'instructor')
        throw new Problem('Only instructors can open the inbox.', 403)
      return Response.json(await inbox(request, env, userId), { headers })
    }
    if (path === '/api/test-delivery') {
      if (profile.role !== 'instructor')
        throw new Problem('Only instructors can test delivery.', 403)
      if (request.method !== 'POST') throw new Problem('Unsupported method.', 405)
      if (Number(request.headers.get('content-length')) > 32 || (await request.text()) !== '{}')
        throw new Problem('Test delivery does not accept message fields.')
      return Response.json(await testDelivery(env, userId, signedInEmail), { headers })
    }
    const retry = path === '/api/retry'
    const sending = path === '/api/send'
    const mailAction = retry || sending
    if (studentId && mailAction) throw new Problem('Only instructors can manage mail.', 403)
    if (path !== '/api/state' && !mailAction) throw new Problem('Unknown endpoint.', 404)
    if (mailAction ? request.method !== 'POST' : !['GET', 'PUT'].includes(request.method)) {
      throw new Problem('Unsupported method.', 405)
    }
    const emailConfigured = configured(env)
    // A provider pause can change without a new workspace revision. Open mail
    // editors can request just the pause, avoiding a full workspace transfer.
    const sendPause = async () => {
      const [remote, local] = await Promise.all([mailHold(env.DB), teamSendHold(env)])
      if (local && local >= (remote ?? 0)) return new TeamSendLimit(local)
      return remote ? heldUntil(remote) : undefined
    }
    const providerStatus = async () => {
      const until = (await sendPause())?.retryAfter
      return new Response(null, {
        status: 204,
        headers: until ? { ...headers, 'X-Achieva-Mail-Hold': String(until) } : headers,
      })
    }
    if (!studentId && request.method === 'GET' && url.searchParams.get('mailStatus') === '1')
      return await providerStatus()
    const since = request.method === 'GET' ? url.searchParams.get('since') : null
    if (!studentId && since && /^[1-9]\d*$/.test(since)) {
      const row = (await env.DB.prepare('SELECT version FROM workspaces WHERE owner_id = ?')
        .bind(userId)
        .first()) as { version: number } | null
      if (row && since === String(row.version)) return await providerStatus()
    }
    const state = await read(env, userId)
    let usedBytes: number
    if (request.method === 'GET') {
      if (studentId) {
        let personal = studentData(state.data, studentId, !!env.TEAM_RECIPIENT)
        if (since === String(state.version)) return new Response(null, { status: 204, headers })
        if (personal.riskReadAt) personal = riskSnapshot(personal, Date.now()).data
        return Response.json(
          {
            profile,
            version: state.version,
            data: personal,
            mail: [],
            emailConfigured: false,
            ownerName: '',
          },
          { headers },
        )
      }
      if (state.data.riskReadAt) state.data = riskSnapshot(state.data, Date.now()).data
      // A removed secret must not prevent unrelated edits after reloading.
      if (!emailConfigured) state.data.emailEnabled = false
      // Refresh time-dependent previews without sending mail on a read.
      state.mail = reconcile(state.data, state.mail, false, undefined, Date.now(), undefined, true)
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
      // The instructor retains permission to save records in a learner preview.
      // That UI is never a delivery trigger, even for an unrelated pending task.
      if ('preview' in body && (typeof body.preview !== 'boolean' || mailAction))
        throw new Problem('Invalid preview action.')
      const previousTemplate = JSON.stringify(state.data.mailTemplate)
      const targets = sending ? readSelection(body.selection) : undefined
      let unchanged = false
      if (sending) {
        if (Object.keys(body).some((key) => !['version', 'selection'].includes(key)))
          throw new Problem('Invalid delivery request.')
      } else if (retry) {
        if (typeof body.id !== 'string' || !body.id.trim())
          throw new Problem('Missing message ID.', 400)
      } else {
        // Keep the previous server stamps for tabs that still submit the
        // entire read list. The merge below validates each delta before use.
        const storedReads = state.data.riskReadAt
        if (state.data.riskReadAt) state.data = riskSnapshot(state.data, now, studentId).data
        const reconcileReads = (after: Data) => {
          const changes = body.changes as WorkspaceUpdate | undefined
          reconcileRiskReads(state.data, after, now, studentId, {
            edits: changes?.alerts,
            legacyList: !!changes?.fields.dismissed,
            storedReads,
          })
        }
        // Materialize clock-only changes before applying edits. An edit that
        // creates a new preview gets the edit time, even for an older grade.
        state.mail = reconcile(state.data, state.mail, false, undefined, now, undefined, true)
        if (studentId) {
          if ('data' in body || !('changes' in body))
            throw new Problem('Only study record changes are allowed.', 403)
          const merged = applyStudentChanges(state.data, studentId, body.changes, !!env.TEAM_RECIPIENT)
          validate(merged, state.data)
          recordPlanCompletions(state.data, merged, now)
          reconcileReads(merged)
          state.data = merged
          // A personal save cannot trigger delivery or change instructor settings.
          state.mail = reconcile(state.data, state.mail, false, undefined, now)
          await writeStored(env.DB, userId, state)
          return Response.json(
            {
              profile,
              version: state.version,
              data: studentData(state.data, studentId, !!env.TEAM_RECIPIENT),
              mail: [],
              emailConfigured: false,
              ownerName: '',
            },
            { headers },
          )
        }
        if ('changes' in body) {
          if ('data' in body) throw new Problem('Specify only one update format.', 400)
          body.data = applyChanges(state.data, body.changes)
        }
        validate(body.data, state.data)
        if (env.TEAM_RECIPIENT) {
          for (const learner of body.data.students) {
            if (learner.emailOptIn && learner.email.toLowerCase() !== env.TEAM_RECIPIENT)
              throw new Problem('Live tests can only go to your verified Rutgers address.')
            if (learner.id === 'team-student' &&
                (learner.demo || !state.data.students.some(s => s.id === learner.id)))
              throw new Problem('Use Reset testing records to restore the linked Student login.')
          }
        }
        // Older clients may reorder otherwise identical memberships. Only
        // restore order after validating uniqueness and every course ID.
        if (body.data.students !== state.data.students) {
          const prior = new Map(state.data.students.map((s) => [s.id, s.courseIds]))
          for (const student of body.data.students) {
            const ids = prior.get(student.id)
            if (ids && ids.length === student.courseIds.length && ids.every((id) => student.courseIds.includes(id)))
              student.courseIds = ids
          }
        }
        recordPlanCompletions(state.data, body.data, now)
        rememberMailTitles(state.data, body.data)
        reopenRescheduledAlerts(state.data, body.data)
        reconcileReads(body.data)
        captureGradeRisk(state.data, body.data, now)
        // Compare the validated records, including server-owned grade history.
        // A no-op must not consume a revision or trigger an automatic delivery.
        const edits = body.changes as WorkspaceUpdate | undefined
        unchanged =
          !body.preview &&
          !edits?.alerts?.length &&
          sameRecords(state.data, body.data)
        state.data = body.data
        if (!emailConfigured && state.data.emailEnabled) {
          throw new Problem('Configure the email provider before enabling live delivery.')
        }
      }
      if (unchanged) {
        usedBytes = storageUsed(state)
      } else {
        state.mail = reconcile(
          state.data,
          state.mail,
          emailConfigured &&
            !body.preview &&
            previousTemplate === JSON.stringify(state.data.mailTemplate),
          retry ? (body.id as string) : undefined,
          now,
          targets,
          mailAction,
        )
        // Claim the outbox atomically with the data update. Losing writers never send.
        let queued = state.mail.filter((m) => m.status === 'queued')
        if (queued.length) {
          // Preserve ordinary academic edits while provider traffic is paused.
          const pause = await sendPause()
          const hold = Math.max(pause?.retryAfter ?? 0, ...queued.map((m) => m.retryAfter ?? 0))
          if (hold > Date.now()) {
            if (mailAction) throw pause?.retryAfter === hold ? pause : heldUntil(hold)
            for (const entry of queued) deferMail(entry, hold)
            queued = []
          }
        }
        await Promise.all(queued.map((m) => reservePayload(m, env)))
        usedBytes = await writeStored(env.DB, userId, state)
        if (queued.length) {
          // Another tab can encounter a limit while the claim is being saved.
          const hold = (await sendPause())?.retryAfter
          if (hold) for (const entry of queued) deferMail(entry, hold)
          else await Promise.all(queued.map((m) => deliver(m, env)))
          usedBytes = await writeStored(env.DB, userId, state)
        }
      }
    }
    const providerHold = env.RESEND_API_KEY?.trim() ? (await sendPause())?.retryAfter : undefined
    return Response.json(
      {
        ...state,
        profile,
        providerHold,
        mail: await verifiedMail(state.mail, env, providerHold),
        emailConfigured,
        deliverySetup: deliverySetup(env, signedInEmail),
        ...(env.TEAM_RECIPIENT ? { teamRecipient: env.TEAM_RECIPIENT } : {}),
        ownerName,
        storage: { usedBytes, maxBytes },
      } satisfies State,
      { headers },
    )
  } catch (error) {
    const known = error instanceof Problem
    const retryAfter = known && error.status === 429 ? error.retryAfter : undefined
    return Response.json(
      {
        error: known ? error.message : 'Workspace temporarily unavailable. Refresh and try again.',
      },
      {
        status: known ? error.status : 503,
        headers:
          retryAfter === undefined
            ? headers
            : {
                ...headers,
                'X-Achieva-Mail-Hold': String(retryAfter),
                'Retry-After': String(Math.max(0, Math.ceil((retryAfter - Date.now()) / 1000))),
              },
      },
    )
  }
}
