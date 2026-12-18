// Team-only mail tests. No network calls, credentials or real student identities.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { localDatabase, migrateLocal } from './local-db.mjs'

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context)
  },
})
const { inbox } = await import('./inbox.ts')
const { testDelivery, reservePayload, deliver, reconcile, readSelection } = await import('./mail.ts')
const { claimTeamSend } = await import('./team-mail.ts')
const { Problem } = await import('./validation.ts')
hooks.deregister()

const migration = readFileSync(new URL('../../../team/migrations/0002_mail_limits.sql', import.meta.url), 'utf8')
const status = (code) => (err) => err instanceof Problem && err.status === code
const one = 'one@scarletmail.rutgers.edu'
const two = 'two@rutgers.edu'
function setup(t) {
  const db = new DatabaseSync(':memory:')
  migrateLocal(db)
  db.exec(migration)
  t.after(() => db.close())
  const create = (id, email) => {
    const mailbox = 'team-' + id.repeat(32) + '@notify.myachieva.me'
    const env = {
      DB: localDatabase(db),
      ACHIEVA_INBOX_OWNER: id,
      TEAM_RECIPIENT: email,
      RESEND_API_KEY: 'send-fixture',
      RESEND_INBOX_API_KEY: 'read-fixture',
      ALERT_FROM: 'Achieva <' + mailbox + '>',
      ACHIEVA_TEST_TO: email,
    }
    return {
      env,
      mailbox,
      read(path = '', body) {
        const request = new Request('https://test.invalid/api/inbox' + path, {
          method: body ? 'POST' : 'GET',
          body: body ? JSON.stringify(body) : undefined,
        })
        return inbox(request, env, id)
      },
      testDelivery: () => testDelivery(env, id, 'override@example.org'),
      message: {
        id: crypto.randomUUID(),
        created_at: '2026-10-02T12:00:00Z',
        from: 'Learner <' + email + '>',
        to: ['Achieva <' + mailbox + '>'],
        subject: 'Practice',
        text: 'My own study plan',
        message_id: '<original-id@rutgers.edu>',
        reply_to: [],
        cc: [],
      },
    }
  }
  const a = create('a', one)
  const b = create('b', two)
  const provider = {
    pages: { first: { data: [a.message, b.message], has_more: false } },
    reads: [],
    sends: [],
    records: [a.message, b.message],
    status: 200,
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = new URL(url)
    assert.equal(u.origin, 'https://api.resend.com')
    assert.equal(init.redirect, 'manual')
    if (init.method === 'POST') {
      assert.equal(u.pathname, '/emails')
      assert.equal(init.headers.Authorization, 'Bearer send-fixture')
      const data = JSON.parse(init.body)
      provider.sends.push({ data, key: init.headers['Idempotency-Key'] })
      return Response.json({ id: 'fake-receipt' }, { status: provider.status })
    }
    assert.equal(init.headers.Authorization, 'Bearer read-fixture')
    provider.reads.push(u)
    if (u.pathname === '/emails/receiving')
      return Response.json(provider.pages[u.searchParams.get('after') ?? 'first'])
    const item = provider.records.find((m) => m.id === u.pathname.split('/').at(-1))
    return item ? Response.json(item) : Response.json({}, { status: 404 })
  })
  return { a, b, db, provider }
}

function roster(email) {
  return {
    emailEnabled: true,
    courses: [{ id: 'c', code: 'CS', name: 'Foundations' }],
    students: [{ id: 'linked', name: 'Learner', email, emailOptIn: true, courseIds: ['c'] }],
    tasks: [
      { id: 'past', courseId: 'c', title: 'Quiz', due: '2020-01-01T09:00:00.000Z', kind: 'Quiz', maxPoints: 10 },
      { id: 'exam', courseId: 'c', title: 'Exam', due: '2050-01-01T09:00:00.000Z', kind: 'Exam', maxPoints: 100 },
    ],
    grades: [{ studentId: 'linked', taskId: 'past', points: 1 }],
    plans: [],
    reminders: [],
    completed: {},
    dismissed: [],
    preferences: {},
  }
}

test('team test deliveries use separate registered addresses, aliases and provider keys', async (t) => {
  const { a, b, provider } = setup(t)
  t.mock.method(Date, 'now', () => Date.parse('2026-12-17T12:01:00Z'))
  delete a.env.ACHIEVA_TEST_TO
  const first = await a.testDelivery()
  const second = await b.testDelivery()
  assert.deepEqual(await a.testDelivery(), first)
  assert.ok(first.accepted && second.accepted)
  assert.deepEqual(provider.sends.map(({ data }) => data.to), [[one], [two], [one]])
  assert.deepEqual(provider.sends.map(({ data }) => data.from), [a.env.ALERT_FROM, b.env.ALERT_FROM, a.env.ALERT_FROM])
  assert.equal(provider.sends[0].key, provider.sends[2].key)
  assert.notEqual(provider.sends[0].key, provider.sends[1].key)
  assert.equal(JSON.stringify(provider.sends).includes('override@'), false)
})

test('team mail setup fails closed on missing, wrong-domain or mismatched destinations and production alias', async (t) => {
  const { a, provider } = setup(t)
  const defaults = { ...a.env }
  for (const patch of [
    { TEAM_RECIPIENT: undefined },
    { TEAM_RECIPIENT: '' },
    { TEAM_RECIPIENT: 'one@notrutgers.edu', ACHIEVA_TEST_TO: 'one@notrutgers.edu' },
    { TEAM_RECIPIENT: 'one@rutgers.edu.test', ACHIEVA_TEST_TO: 'one@rutgers.edu.test' },
    { ACHIEVA_TEST_TO: two },
    { ALERT_FROM: 'Achieva <alerts@notify.myachieva.me>' },
    { ALERT_FROM: 'team-abc@notify.myachieva.me' },
    { ALERT_FROM: 'Achieva <' + a.mailbox + '>\nBcc: ' + two },
    { ACHIEVA_INBOX_OWNER: '' },
  ]) {
    Object.assign(a.env, defaults, patch)
    await assert.rejects(a.testDelivery(), status(503))
    await assert.rejects(a.read(), (err) => err instanceof Problem)
  }
  assert.equal(provider.reads.length + provider.sends.length, 0)
})

test('team reminders require consent, retain manual selection and preserve automatic delivery', async (t) => {
  const { a, provider } = setup(t)
  const data = roster(one)
  const [automatic] = reconcile(data, [], true)
  assert.equal(automatic.status, 'queued')
  await reservePayload(automatic, a.env)
  await deliver(automatic, a.env)
  assert.equal(automatic.status, 'sent')
  const manual = { ...data, mailManual: true }
  const [preview] = reconcile(manual, [], true)
  assert.equal(preview.status, 'preview')
  const selection = readSelection([{ studentId: 'linked', taskId: 'exam', status: 'preview' }])
  const [queued] = reconcile(manual, [preview], true, undefined, Date.now(), selection)
  await reservePayload(queued, a.env)
  await deliver(queued, a.env)
  assert.equal(queued.status, 'sent')
  data.students[0].emailOptIn = false
  assert.equal(reconcile(data, [], true)[0].status, 'preview')
  assert.throws(() => reconcile(manual, [preview], true, undefined, Date.now(), selection), status(422))
  assert.deepEqual(provider.sends.map(({ data }) => data.to), [[one], [one]])
})

test('team reminder reservation, final dispatch and retry reject another member’s address', async (t) => {
  const { a, b, provider } = setup(t)
  const [blocked] = reconcile(roster(two), [], true)
  await assert.rejects(reservePayload(blocked, a.env), status(403))
  await deliver(blocked, a.env)
  assert.equal(blocked.status, 'failed')
  assert.equal(provider.sends.length, 0)
  const [queued] = reconcile(roster(one), [], true)
  await reservePayload(queued, a.env)
  queued.to = two
  await deliver(queued, a.env)
  assert.equal(queued.status, 'failed')
  assert.equal(provider.sends.length, 0)
  const [retry] = reconcile(roster(one), [], true)
  provider.status = 503
  await reservePayload(retry, a.env)
  await deliver(retry, a.env)
  assert.equal(retry.status, 'failed')
  const [repeat] = reconcile(roster(one), [retry], true, retry.id)
  await assert.rejects(reservePayload(repeat, b.env), status(403))
  await reservePayload(repeat, a.env)
  provider.status = 200
  await deliver(repeat, a.env)
  assert.equal(repeat.status, 'sent')
  assert.equal(provider.sends.length, 2)
  assert.equal(provider.sends[0].key, provider.sends[1].key)
})

test('team final envelope rejects additional addresses and unrecognized delivery fields', async (t) => {
  const { a, provider } = setup(t)
  const input = { from: a.env.ALERT_FROM, to: [one], text: 'Test', subject: 'Test' }
  for (const patch of [
    { from: 'alerts@notify.myachieva.me' }, { to: [one, two] }, { to: [two] }, { to: [] }, { to: [one + '\r\nBcc: ' + two] },
    { cc: [two] }, { bcc: [two] }, { reply_to: two }, { headers: { 'Reply-To': two } },
  ]) await assert.rejects(claimTeamSend(a.env, JSON.stringify({ ...input, ...patch })), status(403))
  assert.equal(provider.sends.length, 0)
})

test('team mailbox filters list, detail, read and reply by exact sender and sole alias', async (t) => {
  const { a, b, provider, db } = setup(t)
  const hidden = [
    { to: [a.mailbox, b.mailbox] },
    { to: [b.mailbox] },
    { from: two },
    { from: '"' + one + '" <' + two + '>' },
    { to: [a.mailbox], cc: [two] },
    { to: [a.mailbox], bcc: [two] },
    { to: ['alerts@notify.myachieva.me'] },
  ].map((patch) => ({ ...a.message, id: crypto.randomUUID(), ...patch, subject: 'Private', text: 'Private' }))
  provider.records.push(...hidden)
  provider.pages.first.data.push(...hidden)
  const list = await a.read()
  assert.equal(list.mailbox, a.mailbox)
  assert.deepEqual(list.messages.map((m) => m.id), [a.message.id])
  assert.equal(provider.reads[0].searchParams.get('to'), a.mailbox)
  assert.equal(JSON.stringify(list).includes('Private'), false)
  assert.equal(JSON.stringify(list).includes(two), false)
  assert.deepEqual((await b.read()).messages.map((m) => m.id), [b.message.id])
  for (const m of [b.message, ...hidden]) {
    const path = '/' + m.id
    await assert.rejects(a.read(path), status(404))
    await assert.rejects(a.read(path + '/read', {}), status(404))
    await assert.rejects(a.read(path + '/reply', { to: one, body: 'Hello', requestId: crypto.randomUUID() }), status(404))
  }
  assert.equal(db.prepare('SELECT count(*) n FROM inbox_reads').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM inbox_replies').get().n, 0)
  assert.equal(provider.sends.length, 0)
})

test('team pagination progresses through hidden pages and never accepts another tester’s cursor', async (t) => {
  const { a, b, provider } = setup(t)
  const now = Date.now()
  provider.pages.first = { data: [b.message], has_more: true }
  provider.pages[b.message.id] = { data: [a.message], has_more: false }
  const list = await a.read()
  assert.deepEqual(list.messages, [])
  assert.ok(list.next && list.next !== b.message.id)
  assert.equal(JSON.stringify(list).includes(b.message.id), false)
  assert.equal((await a.read()).next, list.next)
  const calls = provider.reads.length
  for (const wrong of [b.message.id, a.message.id, 'invalid']) {
    await assert.rejects(a.read('?after=' + wrong), status(400))
  }
  await assert.rejects(b.read('?after=' + list.next), status(400))
  assert.equal(calls, provider.reads.length)
  assert.equal((await a.read('?after=' + list.next)).messages[0].id, a.message.id)
  assert.equal(provider.reads.at(-1).searchParams.get('after'), b.message.id)
  t.mock.method(Date, 'now', () => now + 9 * 3600_000)
  await assert.rejects(a.read('?after=' + list.next), status(400))
})

test('team read flags require a recent verified detail and never grant another workspace access', async (t) => {
  const { a, b, db, provider } = setup(t)
  const path = '/' + a.message.id
  await assert.rejects(a.read(path + '/read', {}), status(404))
  assert.equal((await a.read(path)).read, false)
  const calls = provider.reads.length
  await a.read(path + '/read', {})
  await a.read(path + '/read', {})
  await assert.rejects(b.read(path + '/read', {}), status(404))
  assert.equal(provider.reads.length, calls)
  assert.equal((await a.read()).messages[0].read, true)
  assert.equal((await b.read()).messages[0].read, false)
  assert.equal(db.prepare('SELECT count(*) n FROM inbox_reads').get().n, 1)
})

test('team replies remain private even for identical client IDs and retain thread headers and retry identity', async (t) => {
  const { a, b, provider } = setup(t)
  const requestId = crypto.randomUUID()
  const aPath = '/' + a.message.id, bPath = '/' + b.message.id
  const reply = { requestId, to: one, body: 'Thanks for your test reply.' }
  provider.status = 503
  await assert.rejects(a.read(aPath + '/reply', reply), status(502))
  const pending = await a.read(aPath)
  assert.equal(pending.pending.length, 1)
  assert.equal((await b.read(bPath)).pending.length, 0)
  provider.status = 200
  const receipt = await a.read(aPath + '/reply', reply)
  assert.deepEqual(await a.read(aPath + '/reply', reply), receipt)
  await b.read(bPath + '/reply', { ...reply, to: two })
  assert.equal(provider.sends.length, 3)
  const [first, again, other] = provider.sends
  assert.equal(first.key, again.key)
  assert.notEqual(first.key, other.key)
  assert.equal(first.data.headers['In-Reply-To'], a.message.message_id)
  assert.deepEqual(first.data.to, [one])
  assert.deepEqual(other.data.to, [two])
  assert.equal(first.data.from, a.env.ALERT_FROM)
  assert.equal(other.data.from, b.env.ALERT_FROM)
  assert.deepEqual((await a.read(aPath)).replies, [receipt])
})

test('team inbox refuses redirected Reply-To and malformed or cross-member recipients', async (t) => {
  const { a, provider } = setup(t)
  const path = '/' + a.message.id
  const reply = { requestId: crypto.randomUUID(), to: one, body: 'Hello.' }
  for (const message of [
    { reply_to: [two] },
    { reply_to: [one], headers: { 'Reply-To': two } },
    { reply_to: [one, two] },
    { headers: { 'Reply-To': two } },
  ]) {
    Object.assign(a.message, { reply_to: [], headers: {} }, message)
    assert.equal((await a.read(path)).replyTo, null)
    await assert.rejects(a.read(path + '/reply', reply), status(422))
    await assert.rejects(a.read(path + '/reply', { ...reply, to: two }), status(403))
  }
  assert.equal(provider.sends.length, 0)
})

test('team inbox connection keys cannot be provided, read or replaced by testers', async (t) => {
  const { a, db, provider } = setup(t)
  const payload = { key: 're_' + 'x'.repeat(30) }
  assert.deepEqual(await a.read('/connection'), { connected: true })
  await assert.rejects(a.read('/connect', payload), status(403))
  delete a.env.RESEND_INBOX_API_KEY
  await assert.rejects(a.read('/connect', payload), status(403))
  await assert.rejects(a.read('/connection'), status(503))
  await assert.rejects(a.read(), status(503))
  assert.equal(provider.reads.length + provider.sends.length, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM inbox_connections').get().n, 0)
})

test('team dispatch budget is atomic, isolated, shared across all three paths and renews hourly', async (t) => {
  const { a, b, provider } = setup(t)
  let now = Date.parse('2026-12-17T12:01:00Z')
  t.mock.method(Date, 'now', () => now)
  const [entry] = reconcile(roster(one), [], true)
  await reservePayload(entry, a.env)
  await deliver(entry, a.env)
  assert.equal(entry.status, 'sent')
  await a.read('/' + a.message.id + '/reply', { requestId: crypto.randomUUID(), to: one, body: 'Reply.' })
  const results = await Promise.allSettled(Array.from({ length: 25 }, () => a.testDelivery()))
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 22)
  const failed = results.filter((r) => r.status === 'rejected')
  assert.equal(failed.length, 3)
  assert.ok(failed.every((r) => r.reason.status === 429 && r.reason.retryAfter === Date.parse('2026-12-17T13:00:00Z')))
  assert.equal(provider.sends.length, 24)
  await b.testDelivery()
  now += 3600_000
  await a.testDelivery()
  assert.equal(provider.sends.length, 26)
})
