// Run after pnpm run build:team. Exercise the exact deployable Worker against
// migrated SQLite, with the Resend boundary intercepted before any request.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { migrateLocal, localDatabase } from '../artifacts/achieva-student/server/local-db.mjs'
import { createTester, migrateTeam } from './test-fixture.mjs'
import worker from '../dist/server/index.js'

const addresses = ['a-probe@rutgers.edu', 'b-probe@scarletmail.rutgers.edu', 'c-probe@rutgers.edu']
const origin = 'https://testing.invalid'
const sid = 'team-student'
const root = new URL('../dist/', import.meta.url)
const call = async (env, token, path, body, status = 200) => {
  const headers = {
    Origin: origin,
    'Content-Type': 'application/json',
    'X-Achieva-Client': '1',
    'Sec-Fetch-Site': 'same-origin',
  }
  if (token) headers['X-Achieva-Profile'] = token
  const response = await worker.fetch(
    new Request(origin + '/api/' + path, {
      method: !body ? 'GET' : path === 'state' ? 'PUT' : 'POST',
      headers,
      body: JSON.stringify(body),
    }),
    env,
  )
  const result = await response.json()
  assert.equal(response.status, status, path + ' ' + (result.error ?? 'unexpected HTTP status'))
  return result
}

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  migrateLocal(sqlite)
  migrateTeam(sqlite)
  const db = localDatabase(sqlite)
  const members = await Promise.all(addresses.map((email) => createTester(db, email)))
  const env = { ...members[0].env, TEAM_MEMBERS: addresses.join(',') }
  const requests = []
  const incoming = []
  const transport = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init)
    const parsed = new URL(request.url)
    assert.equal(parsed.origin, 'https://api.resend.com')
    assert.equal(request.headers.get('Authorization'), 'Bearer fixture')
    assert.equal(request.redirect, 'manual')
    if (request.method === 'POST') {
      assert.equal(parsed.pathname, '/emails')
      const body = await request.json()
      const key = request.headers.get('Idempotency-Key')
      assert.ok(key)
      requests.push({ body, key })
      return Response.json({ id: crypto.randomUUID() })
    }
    assert.equal(request.method, 'GET')
    if (parsed.pathname === '/emails/receiving') {
      // Return every mailbox, even unrelated production-shaped mail. The Worker
      // must check both parties independently before returning any summary.
      return Response.json({ data: incoming, has_more: false })
    }
    const message = incoming.find((m) => parsed.pathname === '/emails/receiving/' + m.id)
    return message ? Response.json(message) : Response.json({}, { status: 404 })
  })
  const sessions = await Promise.all(
    members.map(async (member, index) => {
      const login = async (userId) => {
        const grant = await call(env, null, 'login', { userId, password: member[userId] })
        assert.equal(grant.profile.role, userId)
        assert.equal(grant.profile.studentId, userId === 'student' ? sid : '')
        return (...args) => call(env, grant.token, ...args)
      }
      const [instructor, student] = await Promise.all([login('instructor'), login('student')])
      const mailbox = 'team-' + member.alias + '@notify.myachieva.me'
      return {
        instructor, student, mailbox, index, email: addresses[index],
        from: 'Achieva <' + mailbox + '>',
      }
    }),
  )
  return { sessions, incoming, requests, sqlite, transport }
}

test('compiled team Worker and deployed Pages module match byte for byte', () => {
  assert.ok(readFileSync(new URL('server/index.js', root)).equals(readFileSync(new URL('team/_worker.js', root))))
})

test('three independent profile pairs complete isolated test delivery, return mail, read and threaded follow-up', async (t) => {
  const { sessions, incoming, requests, sqlite, transport } = await fixture(t)
  const responses = await Promise.all(
    sessions.map(async ({ instructor, student, email }) => {
      const [academic, personal] = await Promise.all([instructor('state'), student('state')])
      assert.equal(academic.teamRecipient, email)
      assert.equal(academic.data.emailEnabled, false)
      assert.equal(academic.data.students.find((s) => s.id === sid).emailOptIn, false)
      assert.equal(personal.data.students.length, 1)
      assert.equal(personal.data.students[0].email, email)
      assert.equal(personal.data.students[0].id, sid)
      assert.equal(personal.emailConfigured, false)
      assert.deepEqual(personal.mail, [])
      await student('test-delivery', {}, 403)
      await student('inbox', undefined, 403)
      await student('inbox/connection', undefined, 403)
      await instructor('inbox/connect', { key: 'blocked' }, 403)
      await instructor('test-delivery', { to: 'changed@example.invalid' }, 422)
      assert.deepEqual(await instructor('inbox/connection'), { connected: true })
      const response = await instructor('test-delivery', {})
      assert.ok(response.accepted)
      assert.match(response.code, /^[A-F0-9]{8}$/)
      return response
    }),
  )
  assert.equal(requests.length, 3)
  assert.equal(transport.mock.callCount(), 3)
  for (const { index, email, from, mailbox } of sessions) {
    const sent = requests.find((e) => e.body.from === from)
    assert.deepEqual(sent.body.to, [email])
    assert.ok(sent.body.subject.includes(responses[index].code))
    assert.ok(sent.body.text.includes(responses[index].code))
    assert.equal(sent.body.cc, undefined)
    assert.equal(sent.body.bcc, undefined)
    incoming.push({
      id: crypto.randomUUID(),
      message_id: '<mail-' + index + '@rutgers.edu>',
      from: 'Tester <' + email + '>',
      to: [mailbox], cc: [], bcc: [], reply_to: [],
      subject: 'Re: ' + sent.body.subject,
      text: 'Reply for test ' + responses[index].code,
      created_at: new Date().toISOString(),
    })
  }
  incoming.push({
    ...incoming[0],
    id: crypto.randomUUID(),
    from: 'office@example.invalid',
    to: ['alerts@notify.myachieva.me'],
    subject: 'Unrelated record',
    text: 'Never show this in a team inbox',
  })
  const commonRequestId = crypto.randomUUID()
  await Promise.all(
    sessions.map(async ({ instructor, student, email, mailbox, index }) => {
      const page = await instructor('inbox')
      const own = incoming[index]
      const thread = 'inbox/' + own.id
      assert.equal(page.mailbox, mailbox)
      assert.deepEqual(page.messages.map((m) => m.id), [own.id])
      assert.equal(page.messages[0].read, false)
      assert.equal(page.messages[0].fromAddress, email)
      assert.equal(page.next, null)
      const reply = { to: email, requestId: commonRequestId, body: 'Confirmed ' + responses[index].code }
      for (const other of incoming.filter((message) => message.id !== own.id)) {
        const forbidden = 'inbox/' + other.id
        await instructor(forbidden, undefined, 404)
        await instructor(forbidden + '/read', {}, 404)
        await instructor(forbidden + '/reply', reply, 404)
        assert.ok(!JSON.stringify(page).includes(other.subject))
      }
      const detail = await instructor(thread)
      assert.equal(detail.text, own.text)
      assert.equal(detail.replyTo, email)
      await instructor(thread + '/read', {})
      assert.equal((await instructor('inbox')).messages[0].read, true)
      await student(thread, undefined, 403)
      await student(thread + '/read', {}, 403)
      await student(thread + '/reply', reply, 403)
      await instructor(thread + '/reply', { ...reply, to: addresses[(index + 1) % 3] }, 403)
      const sent = await instructor(thread + '/reply', reply)
      assert.deepEqual(await instructor(thread + '/reply', reply), sent)
      assert.deepEqual((await instructor(thread)).replies, [sent])
      const refreshed = await instructor('inbox')
      assert.equal(refreshed.messages[0].replied, true)
      for (const reader of [student, instructor]) {
        const state = await reader('state')
        assert.equal(state.version, 1)
        assert.ok(!JSON.stringify(state).includes(own.text))
        assert.ok(!JSON.stringify(state).includes(reply.body))
      }
    }),
  )
  assert.equal(requests.length, 6)
  assert.equal(new Set(requests.map((m) => m.key)).size, 6)
  assert.equal(sqlite.prepare('SELECT count(*) n FROM inbox_reads').get().n, 3)
  assert.equal(sqlite.prepare('SELECT count(*) n FROM inbox_replies WHERE sent_at IS NOT NULL').get().n, 3)
  for (const { index, from, email } of sessions) {
    const reply = requests.find((m) => m.body.from === from && m.body.headers)
    assert.deepEqual(reply.body.to, [email])
    assert.equal(reply.body.headers['In-Reply-To'], incoming[index].message_id)
    assert.equal(reply.body.headers.References, incoming[index].message_id)
    assert.equal(reply.body.text, 'Confirmed ' + responses[index].code)
  }
})

test('three concurrent Instructor and Student pairs retain consent, grade changes and private risk delivery', async (t) => {
  const { sessions, requests } = await fixture(t)
  const now = Date.now()
  const states = await Promise.all(
    sessions.map(async ({ instructor, student, email, index }) => {
      let { version, data } = await instructor('state')
      const course = data.courses.find((c) => c.id === 'cs-301')
      const linked = data.students.find((s) => s.id === sid)
      const quiz = { id: 'q', title: 'Practice quiz', courseId: course.id, kind: 'Quiz', maxPoints: 100, due: new Date(now - 86400000).toISOString() }
      data = {
        courses: [course],
        students: [{ ...linked, courseIds: [course.id] }],
        tasks: [quiz, { ...quiz, id: 'exam', title: 'Midterm', kind: 'Exam', due: new Date(now + 7 * 86400000).toISOString() }],
        grades: [{ studentId: sid, taskId: 'q', points: 5 + index }],
        plans: [], reminders: [], completed: {}, dismissed: [], preferences: {},
        emailEnabled: true, mailManual: true, mailCourses: [course.id],
      }
      const preview = await instructor('state', { version, data })
      assert.equal(preview.mail.length, 1)
      assert.equal(preview.mail[0].status, 'preview')
      assert.equal(preview.mail[0].to, email)
      const selection = [{ studentId: sid, taskId: 'exam', status: 'preview' }]
      await instructor('send', { version: preview.version, selection }, 422)
      await student('send', { version: preview.version, selection }, 403)
      const personal = await student('state')
      assert.equal(personal.data.grades[0].points, 5 + index)
      assert.equal(personal.data.students[0].emailOptIn, false)
      preview.data.students[0].emailOptIn = true
      return { preview, selection }
    }),
  )
  assert.equal(requests.length, 0)
  await Promise.all(
    sessions.map(async ({ instructor, student, index, email }) => {
      const { preview, selection } = states[index]
      preview.data.mailManual = index !== 1
      let sent = await instructor('state', { version: preview.version, data: preview.data })
      if (preview.data.mailManual) {
        assert.equal(sent.mail[0].status, 'preview')
        sent = await instructor('send', { version: sent.version, selection })
      }
      assert.equal(sent.mail[0].status, 'sent')
      assert.equal(sent.mail[0].to, email)
      await instructor('send', { version: sent.version, selection }, 422)
      const personal = await student('state')
      assert.equal(personal.data.students[0].emailOptIn, true)
      assert.equal(personal.data.grades[0].points, 5 + index)
      assert.deepEqual(personal.mail, [])
      const original = sent.data.students[0]
      original.emailOptIn = false
      original.email = addresses[(index + 1) % 3]
      const changed = await instructor('state', { version: sent.version, data: sent.data })
      changed.data.students[0].emailOptIn = true
      await instructor('state', { version: changed.version, data: changed.data }, 422)
    }),
  )
  assert.equal(requests.length, 3)
  for (const { from, email } of sessions) {
    const reminder = requests.find((m) => m.body.from === from)
    assert.deepEqual(reminder.body.to, [email])
    assert.ok(reminder.body.text.includes('Midterm'))
  }
})
