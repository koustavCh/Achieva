// Exercise the built team Worker with an in-memory workspace and a simulated mail provider.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { migrateLocal, localDatabase } from '../artifacts/achieva-student/server/local-db.mjs'
import { createTester, migrateTeam } from './test-fixture.mjs'
import worker from '../dist/server/index.js'

const origin = 'https://testing.invalid'
const hour = 3_600_000
const start = Date.parse('2026-12-17T20:23:00Z')
const reset = Date.parse('2026-12-17T21:00:00Z')
const email = 'mail-fixture@scarletmail.rutgers.edu'
const other = 'other-fixture@rutgers.edu'
const sid = 'team-student'
const draft = (body) => ({ body, to: email, requestId: crypto.randomUUID() })

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  migrateLocal(sqlite)
  migrateTeam(sqlite)
  const db = localDatabase(sqlite)
  const member = await createTester(db, email)
  const second = await createTester(db, other)
  const env = { ...member.env, TEAM_MEMBERS: [email, other].join(',') }
  const msg = {
    from: email,
    to: ['team-' + member.alias + '@notify.myachieva.me'],
    cc: [], bcc: [],
    subject: 'Re: Test',
    text: 'Hello',
    id: crypto.randomUUID(),
    message_id: '<test@rutgers.edu>',
    created_at: new Date(start).toISOString(),
  }
  const thread = 'inbox/' + msg.id
  const reply = thread + '/reply'
  const clock = { now: start }
  t.mock.method(Date, 'now', () => clock.now)
  const sent = []
  const statuses = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = new URL(url)
    assert.equal(u.origin, 'https://api.resend.com')
    if (init.method === 'POST') {
      assert.equal(u.pathname, '/emails')
      sent.push({ body: JSON.parse(init.body), key: init.headers['Idempotency-Key'] })
      const status = statuses.shift() ?? 200
      return Response.json({ id: crypto.randomUUID() }, { status, headers: { 'Retry-After': '60' } })
    }
    if (u.pathname === '/emails/receiving/' + msg.id) return Response.json(msg)
    assert.equal(u.pathname, '/emails/receiving')
    return Response.json({ data: [msg], has_more: false })
  })
  async function call(token, path, body, expected = 200) {
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Achieva-Client': '1' }
    if (token) headers['X-Achieva-Profile'] = token
    const request = new Request(origin + '/api/' + path, {
      headers,
      method: body ? (path === 'state' ? 'PUT' : 'POST') : 'GET',
      body: JSON.stringify(body),
    })
    const res = await worker.fetch(request, env)
    const data = res.status === 204 ? {} : await res.json()
    if (expected !== 'race') assert.equal(res.status, expected, path + ' ' + (data.error ?? ''))
    return { ...data, statusCode: res.status, headers: res.headers }
  }
  async function login(tester = member, userId = 'instructor') {
    const { token } = await call(null, 'login', { userId, password: tester[userId] })
    return call.bind(null, token)
  }
  const api = await login()
  async function fill(n) {
    for (let i = 0; i < n; i++) await api(reply, draft('Isolated response ' + i))
    assert.equal(new Set(sent.map(({ key }) => key)).size, sent.length)
  }
  return { api, clock, login, second, sent, statuses, thread, reply, fill, db }
}

async function setupReminders(api, count = 1) {
  const { version, data } = await api('state')
  const course = data.courses.find((c) => c.id === 'cs-301')
  const linked = data.students.find((s) => s.id === sid)
  const quiz = {
    id: 'q', title: 'Practice', kind: 'Quiz', courseId: course.id,
    maxPoints: 100, due: new Date(start - 24 * hour).toISOString(),
  }
  const exams = Array.from({ length: count }, (_, i) => ({
    ...quiz, id: 'exam' + i, title: 'Test ' + i, kind: 'Exam',
    due: new Date(start + (7 * 24 + i) * hour).toISOString(),
  }))
  const saved = await api('state', {
    version,
    data: {
      courses: [course],
      students: [{ ...linked, courseIds: [course.id], emailOptIn: true }],
      tasks: [quiz, ...exams],
      grades: [{ studentId: sid, taskId: 'q', points: 5 }],
      plans: [], reminders: [], completed: {}, dismissed: [], preferences: {},
      emailEnabled: true, mailManual: true, mailCourses: [course.id],
    },
  })
  assert.equal(saved.mail.length, count)
  assert.ok(saved.mail.every((m) => m.status === 'preview'))
  const selection = exams.map(({ id }) => ({ studentId: sid, taskId: id, status: 'preview' }))
  return { ...saved, selection }
}

function waiting(m) {
  assert.equal(m.status, 'waiting')
  assert.equal(m.retryAfter, reset)
  for (const field of ['firstAttemptAt', 'snapshot', 'reservedAt', 'error', 'retryBlocked'])
    assert.equal(m[field], undefined, field)
}

test('24 distinct replies pause only their tester and leave blocked drafts and reminders usable the next day', async (t) => {
  const { api, clock, login, second, sent, thread, reply, fill } = await fixture(t)
  await fill(24)
  assert.equal(sent.length, 24)
  const original = draft('Discuss next steps')
  const a = await api(reply, original, 429)
  const b = await api('test-delivery', {}, 429)
  const { version, data, selection, providerHold } = await setupReminders(api)
  const c = await api('send', { version, selection }, 429)
  for (const response of [a, b, c]) {
    assert.equal(response.headers.get('X-Achieva-Mail-Hold'), String(reset))
    assert.equal(response.headers.get('Retry-After'), String((reset - start) / 1000))
  }
  assert.equal(providerHold, reset)
  const refresh = await api('state?mailStatus=1', undefined, 204)
  assert.equal(refresh.headers.get('X-Achieva-Mail-Hold'), String(reset))
  const detail = await api(thread)
  assert.equal(detail.replies.length, 24)
  assert.deepEqual(detail.pending, [])
  assert.equal((await api('inbox')).messages[0].pending, false)
  const before = await api('state')
  assert.equal(before.version, version)
  assert.equal(before.mail[0].firstAttemptAt, undefined)
  data.mailManual = false
  data.grades[0].points = 4
  const saved = await api('state', { version, data })
  waiting(saved.mail[0])
  const student = await login(undefined, 'student')
  const personal = await student('state')
  assert.equal(personal.data.grades[0].points, 4)
  assert.equal(personal.providerHold, undefined)
  assert.deepEqual(personal.mail, [])
  assert.equal(sent.length, 24)
  const independent = await login(second)
  assert.equal((await independent('state')).providerHold, undefined)
  await independent('test-delivery', {})
  assert.deepEqual(sent[24].body.to, [other])
  clock.now = start + 24 * hour
  const nextDay = await login()
  assert.equal((await nextDay('state')).providerHold, undefined)
  assert.equal(sent.length, 25)
  const receipt = await nextDay(reply, original)
  assert.equal(receipt.requestId, original.requestId)
  assert.equal((await nextDay(reply, original)).sentAt, receipt.sentAt)
  const retried = await nextDay('retry', { version: saved.version, id: saved.mail[0].id })
  assert.equal(retried.mail[0].status, 'sent')
  assert.equal(retried.mail[0].firstAttemptAt, new Date(clock.now).toISOString())
  assert.equal(sent.length, 27)
  assert.equal(sent[25].body.text, original.body)
  assert.equal(new Set(sent.map(({ key }) => key)).size, 27)
})

test('two tabs competing for the final reply slot leave no phantom pending record', async (t) => {
  const { api, clock, login, sent, thread, reply, fill } = await fixture(t)
  await fill(23)
  const tab = await login()
  const drafts = [draft('First tab'), draft('Second tab')]
  const results = await Promise.all([api, tab].map((send, i) => send(reply, drafts[i], 'race')))
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 429])
  const blocked = drafts[results.findIndex((r) => r.statusCode === 429)]
  const detail = await api(thread)
  assert.deepEqual(detail.pending, [])
  assert.equal(detail.replies.length, 24)
  assert.equal(sent.length, 24)
  clock.now = reset - 1
  await api(reply, blocked, 429)
  clock.now = reset
  assert.equal((await api('state?mailStatus=1', undefined, 204)).headers.get('X-Achieva-Mail-Hold'), null)
  assert.equal((await api(reply, blocked)).requestId, blocked.requestId)
  assert.equal(sent.length, 25)
})

test('automatic batch crossing the last slot defers the unsent reminder without consuming its retry window', async (t) => {
  const { api, clock, login, sent, fill } = await fixture(t)
  const { version, data } = await setupReminders(api, 2)
  await fill(23)
  data.mailManual = false
  const saved = await api('state', { version, data })
  assert.deepEqual(saved.mail.map((m) => m.status).sort(), ['sent', 'waiting'])
  const deferred = saved.mail.find((m) => m.status === 'waiting')
  waiting(deferred)
  assert.equal(sent.length, 24)
  clock.now = start + 24 * hour
  const nextDay = await login()
  const retried = await nextDay('retry', { version: saved.version, id: deferred.id })
  assert.ok(retried.mail.every((m) => m.status === 'sent'))
  assert.equal(sent.length, 25)
  assert.notEqual(sent[23].key, sent[24].key)
})

test('provider 429 and unconfirmed replies retain their original keys and clocks across a later local limit', async (t) => {
  const { api, clock, sent, statuses, thread, reply, fill } = await fixture(t)
  const { version, selection } = await setupReminders(api)
  const original = draft('Provider receipt missing')
  statuses.push(503, 429)
  await api(reply, original, 502)
  const pending = (await api(thread)).pending
  assert.equal(pending.length, 1)
  const failed = await api('send', { version, selection })
  const [attempt] = failed.mail
  assert.equal(attempt.status, 'failed')
  assert.equal(attempt.retryAfter, start + 60_000)
  assert.equal(attempt.firstAttemptAt, new Date(start).toISOString())
  clock.now += 60_000
  await fill(22)
  const retry = { version: failed.version, id: attempt.id }
  await api('retry', retry, 429)
  await api(reply, original, 429)
  assert.equal(sent.length, 24)
  const [stillFailed] = (await api('state')).mail
  assert.equal(stillFailed.status, 'failed')
  assert.equal(stillFailed.firstAttemptAt, attempt.firstAttemptAt)
  assert.equal(stillFailed.error, attempt.error)
  assert.deepEqual((await api(thread)).pending, pending)
  clock.now = reset
  await api(reply, original)
  assert.equal((await api('retry', retry)).mail[0].status, 'sent')
  assert.deepEqual(sent.slice(24), sent.slice(0, 2))
})

test('another tab taking the final slot during a retry preserves its earlier provider failure', async (t) => {
  const { api, clock, sent, statuses, fill, db } = await fixture(t)
  const { version, selection } = await setupReminders(api)
  statuses.push(503)
  const failed = await api('send', { version, selection })
  const [attempt] = failed.mail
  assert.equal(attempt.status, 'failed')
  assert.match(attempt.error, /503/)
  await fill(22)
  clock.now += 120_000
  // Pause just before the atomic quota claim, after both advisory checks.
  // Send a real Worker request for the last slot while the retry waits.
  const prepare = db.prepare
  let intercept = true
  t.mock.method(db, 'prepare', (sql) => {
    const statement = prepare(sql)
    if (!intercept || !/INSERT INTO team_mail_limits/.test(sql)) return statement
    intercept = false
    return {
      bind(...args) {
        const bound = statement.bind(...args)
        return {
          ...bound,
          async run() {
            await api('test-delivery', {})
            return bound.run()
          },
        }
      },
    }
  })
  const paused = await api('retry', { version: failed.version, id: attempt.id })
  assert.equal(intercept, false)
  assert.equal(sent.length, 24)
  assert.match(sent[23].body.subject, /delivery test/)
  assert.equal(paused.mail[0].retryAfter, reset)
  for (const field of ['id', 'firstAttemptAt', 'error', 'status', 'snapshot'])
    assert.deepEqual(paused.mail[0][field], attempt[field], field)
  clock.now = reset
  const retried = await api('retry', { version: paused.version, id: attempt.id })
  assert.equal(retried.mail[0].status, 'sent')
  assert.deepEqual(sent[24], sent[0])
})

test('a rejected duplicate reply does not consume the last hourly send', async (t) => {
  const { api, sent, fill, reply, thread } = await fixture(t)
  await fill(23)
  for (const body of ['Isolated response 0', ' Isolated response 1 '])
    await api(reply, draft(body), 409)
  assert.equal(sent.length, 23)
  assert.equal((await api('state?mailStatus=1', undefined, 204)).headers.get('X-Achieva-Mail-Hold'), null)
  const last = draft('The real 24th message')
  assert.equal((await api(reply, last)).requestId, last.requestId)
  assert.equal((await api(reply, last)).requestId, last.requestId)
  await api(reply, draft('After the cap'), 429)
  assert.equal(sent.length, 24)
  assert.deepEqual((await api(thread)).pending, [])
})
