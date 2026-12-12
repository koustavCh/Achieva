// Run with Node >=24. All SQL executes locally. Every provider request is intercepted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Match the bundler's extensionless TypeScript resolution without build output.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier.startsWith('.') && !specifier.endsWith('.ts') ? specifier + '.ts' : specifier,
      context,
    )
  },
})
const { handleApi } = await import('./api.ts')
const { isAssigned, rawScore } = await import('../src/academic/types.ts')
const { calculateRisks } = await import('../src/academic/risk.ts')
hooks.deregister()

function harness(t, live = false) {
  const db = new DatabaseSync(':memory:')
  const dir = new URL('../../../drizzle/', import.meta.url)
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'))
  }
  t.after(() => db.close())
  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          bind(...args) {
            return {
              first: async () => stmt.get(...args) ?? null,
              run: async () => ({ meta: stmt.run(...args) }),
            }
          },
        }
      },
    },
    ...(live ? { RESEND_API_KEY: 'test-fixture', ALERT_FROM: 'Achieva <no-reply@example.com>' } : {}),
  }
  let success = true
  const provider = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    provider.push({ url, ...init })
    return success
      ? Response.json({ id: 'receipt' })
      : Response.json({ error: 'not exposed' }, { status: 503 })
  })
  async function call(method = 'GET', body, owner = 'a', status = 200, path = '/api/state') {
    const req = new Request('https://test.invalid' + path, {
      method,
      body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await handleApi(req, env, owner, 'Owner')
    const value = await res.json()
    assert.equal(res.status, status, value.error)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    return value
  }
  const put = (state, status = 200) =>
    call('PUT', { version: state.version, data: state.data }, 'a', status)
  const retry = (state, status = 200) =>
    call('POST', { version: state.version, id: state.mail[0].id }, 'a', status, '/api/retry')
  return {
    call,
    put,
    retry,
    provider,
    env,
    fail: () => {
      success = false
    },
    succeed: () => {
      success = true
    },
  }
}

function fixture() {
  return {
    courses: [
      {
        id: 'c',
        code: 'C',
        name: 'Logic',
        instructor: 'Instructor',
        room: '1',
        section: 'A',
        color: 'blue',
      },
    ],
    students: [
      {
        id: 'learner',
        name: 'Test learner',
        email: 'person@fixture.school',
        year: 'Year 2',
        courseIds: ['c'],
        emailOptIn: false,
      },
    ],
    tasks: [
      {
        id: 'past',
        courseId: 'c',
        title: 'Earlier quiz',
        kind: 'Quiz',
        due: '2020-01-01T09:00:00.000Z',
        maxPoints: 10,
      },
      {
        id: 'new',
        courseId: 'c',
        title: 'Internal task name',
        kind: 'Exam',
        due: '2050-01-01T09:00:00.000Z',
        maxPoints: 100,
      },
    ],
    grades: [{ studentId: 'learner', taskId: 'past', points: 2 }],
    plans: [],
    reminders: [],
    completed: {},
    dismissed: [],
    preferences: {},
    emailEnabled: false,
  }
}

test('owner isolation, persisted seed, safe preview and optimistic concurrency', async (t) => {
  const { call, put, provider } = harness(t)
  await call('GET', undefined, '', 401)
  const first = await call()
  assert.ok(first.mail.length > 0)
  assert.ok(first.mail.every((m) => m.status === 'preview'))
  assert.deepEqual(first, await call())
  const changed = await put({ ...first, data: fixture() })
  assert.equal(changed.mail.length, 1)
  assert.equal(changed.mail[0].status, 'preview')
  assert.deepEqual(changed, await call())
  await put(first, 409)
  assert.deepEqual(changed, await call())
  assert.equal((await call('GET', undefined, 'b')).version, 1)
  changed.data.emailEnabled = true
  await put(changed, 422)
  assert.equal(provider.length, 0)
})

test('bad grade, duplicate, date, enrollment, student and reminder updates cannot corrupt saved data', async (t) => {
  const { call, put } = harness(t)
  const before = await call()
  const invalid = [
    (d) => (d.grades[0].points = -1),
    (d) => (d.grades[0].points = 11),
    (d) => d.grades.push(d.grades[0]),
    (d) => (d.grades[0].studentId = 'other'),
    (d) => (d.tasks[1].due = 'wrong'),
    (d) => (d.students[0].courseIds = ['z']),
    (d) => d.students.push({ ...d.students[0], id: 'second' }),
    (d) => (d.students[0].email = 'a@x.org,b@y.edu'),
    (d) => (d.completed.learner = ['fake']),
    (d) =>
      d.reminders.push({
        id: 'r',
        studentId: 'absent',
        title: 'remind',
        at: d.tasks[0].due,
        read: false,
      }),
  ]
  for (const edit of invalid) {
    const data = fixture()
    edit(data)
    await put({ ...before, data }, 422)
  }
  assert.deepEqual(before, await call())
})

test('plans and alerts persist, completion and grades retire previews, roster deletion clears associated mail', async (t) => {
  const { call, put } = harness(t)
  let state = await call()
  state.data = fixture()
  const base = { id: 'r', studentId: 'learner', courseId: 'c', taskId: 'new', title: 'Study' }
  const at = state.data.tasks[1].due
  state.data.plans.push({ ...base, start: at, minutes: 40, done: false })
  state.data.reminders.push({ ...base, at, read: false })
  state = await put(state)
  assert.deepEqual(await call(), state)
  assert.equal(state.mail.length, 1)
  state.data.completed.learner = ['new']
  state = await put(state)
  assert.equal(state.mail.length, 0)
  state.data.completed.learner = []
  state.data.grades.push({ studentId: 'learner', taskId: 'new', points: 0 })
  state = await put(state)
  assert.equal(state.mail.length, 0)
  state.data.grades.pop()
  state = await put(state)
  assert.equal(state.mail.length, 1)
  state.data = { ...state.data, students: [], plans: [], grades: [], reminders: [], completed: {} }
  assert.deepEqual((await put(state)).mail, [])
})

test('opt-in, provider setup, sample safeguards, generic copy and permanent task deduplication', async (t) => {
  const { call, put, provider, retry } = harness(t, true)
  let state = await call()
  state.data.emailEnabled = true
  state = await put(state)
  assert.equal(provider.length, 0)
  state.data = fixture()
  state.data.emailEnabled = true
  state = await put(state)
  assert.equal(provider.length, 0)
  state.data.students[0].emailOptIn = true
  state = await put(state)
  assert.equal(state.mail[0].status, 'sent')
  assert.equal(provider.length, 1)
  const sent = provider[0]
  assert.equal(sent.url, 'https://api.resend.com/emails')
  assert.deepEqual(JSON.parse(sent.body).to, ['person@fixture.school'])
  assert.doesNotMatch(sent.body, /Test learner|Internal task name|Logic|20%/)
  assert.ok(sent.headers['Idempotency-Key'].includes(state.mail[0].id))
  await retry(state, 422)
  state.data.grades[0].points = 10
  state = await put(state)
  state.data.grades[0].points = 2
  state = await put(state)
  assert.equal(provider.length, 1)
  state.data.students[0].email = 'new@fixture.school'
  await put(state, 422)
})

test('failed delivery can retry under the same provider key without sending on routine saves', async (t) => {
  const { call, put, retry, provider, fail, succeed } = harness(t, true)
  const initial = await call()
  initial.data = fixture()
  initial.data.students[0].emailOptIn = true
  initial.data.emailEnabled = true
  fail()
  let state = await put(initial)
  assert.equal(state.mail[0].status, 'failed')
  assert.doesNotMatch(JSON.stringify(state), /test-fixture|not exposed/)
  state = await put(state)
  assert.equal(provider.length, 1)
  succeed()
  state = await retry(state)
  assert.equal(state.mail[0].status, 'sent')
  assert.equal(provider.length, 2)
  assert.equal(provider[0].headers['Idempotency-Key'], provider[1].headers['Idempotency-Key'])
  assert.equal(provider[0].body, provider[1].body)
})

test('competing saves send once and sender removal does not block unrelated changes', async (t) => {
  const { call, put, provider, env } = harness(t, true)
  const state = await call()
  state.data = fixture()
  state.data.emailEnabled = true
  state.data.students[0].emailOptIn = true
  const request = () =>
    handleApi(
      new Request('https://test.invalid/api/state', { method: 'PUT', body: JSON.stringify(state) }),
      env,
      'a',
      'Owner',
    )
  const result = await Promise.all([request(), request()])
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409])
  assert.equal(provider.length, 1)
  delete env.RESEND_API_KEY
  const refreshed = await call()
  assert.equal(refreshed.emailConfigured, false)
  assert.equal(refreshed.data.emailEnabled, false)
  refreshed.data.preferences['learner:target'] = '15'
  assert.deepEqual((await put(refreshed)).data, refreshed.data)
})

test('sample students and placeholder domains cannot send even with an enabled provider', async (t) => {
  const { call, put, provider } = harness(t, true)
  const initial = await call()
  initial.data.students[0].emailOptIn = true
  initial.data.emailEnabled = true
  await put(initial, 422)
  initial.data.students[0].demo = false
  await put(initial, 422)
  initial.data = fixture()
  initial.data.students[0].emailOptIn = true
  initial.data.students[0].email = 'sample@example.com'
  initial.data.emailEnabled = true
  const preview = await put(initial)
  assert.equal(preview.mail[0].status, 'preview')
  assert.equal(provider.length, 0)
})

test('limit independent deliveries per update and allow a reviewed follow-up for the remainder', async (t) => {
  const { call, put, provider } = harness(t, true)
  let state = await call()
  state.data = fixture()
  const original = state.data.students[0]
  state.data.students = Array.from({ length: 9 }, (_, i) => ({
    ...original,
    id: 'class' + i,
    email: 'class' + i + '@fixture.school',
    emailOptIn: true,
  }))
  state.data.grades = state.data.students.map((s) => ({ ...state.data.grades[0], studentId: s.id }))
  state.data.emailEnabled = true
  state = await put(state)
  assert.equal(provider.length, 8)
  assert.equal(state.mail.filter((m) => m.status === 'sent').length, 8)
  const last = state.mail.find((m) => m.status === 'failed')
  assert.ok(last)
  state = await call('POST', { id: last.id, version: state.version }, 'a', 200, '/api/retry')
  assert.equal(provider.length, 9)
  assert.equal(state.mail.filter((m) => m.status === 'sent').length, 9)
})

test('a missing course cutoff preserves legacy tasks, and exact percentages stay unrounded', () => {
  const {
    students: [student],
    tasks: [task],
    grades: [grade],
  } = fixture()
  assert.equal(isAssigned(student, task), true)
  assert.equal(isAssigned(student, { ...task, courseId: 'other' }), false)
  student.courseIds.push('other')
  student.enrolledAt = { c: '2020-01-01T04:00:00-05:00' }
  assert.equal(isAssigned(student, task), true)
  const earlier = { ...task, due: '2020-01-01T08:59:59.999Z' }
  assert.equal(isAssigned(student, earlier), false)
  assert.equal(isAssigned(student, { ...earlier, courseId: 'other' }), true)
  assert.equal(rawScore(grade, { ...task, maxPoints: 3 }), (2 / 3) * 100)
})

test('reject invalid enrollment dates and pre-enrollment references without changing saved data', async (t) => {
  const { call, put } = harness(t)
  const data = fixture()
  data.grades = []
  const at = '2022-06-01T13:00:00Z'
  data.students[0].enrolledAt = { c: at }
  const before = await put({ ...(await call()), data })
  for (const enrolledAt of [
    null,
    [],
    at,
    { other: at },
    { c: 0 },
    { c: '2022-02-30T12:00:00Z' },
    { c: 'invalid' },
    { c: '2022-06-01T13:00:00' },
  ]) {
    const invalid = structuredClone(before)
    invalid.data.students[0].enrolledAt = enrolledAt
    await put(invalid, 422)
  }
  const linked = { id: 'link', studentId: 'learner', courseId: 'c', taskId: 'past', title: 'Study' }
  const invalidLinks = [
    { grades: fixture().grades },
    { completed: { learner: ['past'] } },
    { reminders: [{ ...linked, at, read: false }] },
    { plans: [{ ...linked, start: at, minutes: 30, done: false }] },
  ]
  for (const invalid of invalidLinks) {
    await put({ ...before, data: { ...before.data, ...invalid } }, 422)
  }
  assert.deepEqual(await call(), before)
})

test('re-enrolling a learner suppresses prior deadlines in risk and email, while new grades can raise an alert', async (t) => {
  const { call, put, provider } = harness(t, true)
  const data = fixture()
  data.courses.push({ ...data.courses[0], id: 'other', code: 'B' })
  data.students[0].courseIds.push('other')
  data.tasks.push(
    { ...data.tasks[1], id: 'old-exam', due: '2020-02-01T12:00:00Z' },
    { ...data.tasks[0], id: 'other-task', courseId: 'other' },
  )
  let state = await put({ ...(await call()), data })
  assert.deepEqual(await call(), state)
  assert.ok(state.mail.some((m) => m.taskId === 'old-exam' && m.status === 'preview'))
  state.data.students[0].courseIds = ['other']
  state.data.grades = []
  state = await put(state)
  assert.deepEqual(state.mail, [])
  const student = state.data.students[0]
  student.courseIds.push('c')
  student.enrolledAt = { c: '2022-06-01T09:00:00-04:00' }
  student.emailOptIn = true
  state.data.emailEnabled = true
  state = await put(state)
  assert.deepEqual(await call(), state)
  assert.deepEqual(
    calculateRisks(state.data)
      .map((r) => r.taskId)
      .sort(),
    ['new', 'other-task'],
  )
  assert.deepEqual(state.mail, [])
  assert.equal(provider.length, 0)
  state.data.tasks.push({ ...data.tasks[0], id: 'at-cutoff', due: '2022-06-01T13:00:00Z' })
  state.data.grades.push({ studentId: student.id, taskId: 'at-cutoff', points: 1 })
  state = await put(state)
  assert.deepEqual(
    state.mail.map((m) => [m.taskId, m.status]),
    [['new', 'sent']],
  )
  assert.equal(provider.length, 1)
  assert.deepEqual(await call(), state)
})
