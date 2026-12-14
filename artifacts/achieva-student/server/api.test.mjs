// Run with Node >=24. All SQL executes locally. Every provider request is intercepted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { localDatabase, migrateLocal } from './local-db.mjs'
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
const { rateLimitProblem, recordMailLimit } = await import('./mail-backoff.ts')
const { emptyUpdate, workspaceUpdate } = await import('../src/academic/workspace-update.ts')
const { handleApi } = await import('./api.ts')
const { validate } = await import('./validation.ts')
const { deliver, reconcile, reservePayload } = await import('./mail.ts')
const { isAssigned, rawScore } = await import('../src/academic/types.ts')
const { calculateRisks } = await import('../src/academic/risk.ts')
const { deliveryCounts, retryExpired, deliveryExclusion } =
  await import('../src/academic/mail-policy.ts')
const { previewsMatch, readUpdatedPreviews } = await import('../src/academic/workspace-clock.ts')
const { alertsFor } = await import('../src/academic/plan-actions.ts')
const { riskSnapshot } = await import('../src/academic/risk-reads.ts')
hooks.deregister()

// Give each owner a separate valid sample grant. Profile creation and
// revocation are exercised end to end in profiles.test.mjs.
const grant = (owner) =>
  createHash('sha256')
    .update('test-tab-' + owner)
    .digest('hex')
const profileHeader = (owner) => ({ 'X-Achieva-Profile': grant(owner) })
function harness(t, live = false) {
  const db = new DatabaseSync(':memory:')
  migrateLocal(db)
  for (const owner of ['a', 'b']) {
    db.prepare("INSERT INTO profile_sessions VALUES (?, ?, 'instructor', '', ?)").run(
      owner,
      createHash('sha256').update(grant(owner)).digest('hex'),
      // Tests move their clock across deadline and delivery windows in 2030.
      Date.parse('2040-01-01T00:00:00Z'),
    )
  }
  t.after(() => db.close())
  const env = {
    DB: localDatabase(db),
    ...(live
      ? { RESEND_API_KEY: 'test-fixture', ALERT_FROM: 'Achieva <no-reply@example.com>' }
      : {}),
  }
  let success = true
  const provider = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    provider.push({ url, ...init })
    return success
      ? Response.json({ id: 'receipt' })
      : Response.json({ error: 'not exposed' }, { status: 503 })
  })
  async function call(
    method = 'GET',
    body,
    owner = 'a',
    status = 200,
    path = '/api/state',
    session = owner,
  ) {
    const req = new Request('https://test.invalid' + path, {
      method,
      body: body && JSON.stringify(body),
      headers: { ...profileHeader(session), 'Content-Type': 'application/json' },
    })
    const res = await handleApi(req, env, owner, 'Owner')
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    if (res.status === 204) {
      assert.equal(status, 204)
      assert.equal(await res.text(), '')
      return null
    }
    const value = await res.json()
    assert.equal(res.status, status, value.error)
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
    db,
    storedMail: () =>
      JSON.parse(db.prepare('SELECT mail FROM workspaces WHERE owner_id = ?').get('a').mail),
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

test('instructor test uses only the server inbox and never initializes the roster or sends a student reminder', async (t) => {
  const { call, db, env, provider } = harness(t, true)
  env.ALERT_FROM = 'Achieva <onboarding@resend.dev>'
  env.ACHIEVA_TEST_TO = 'owner@fixture.school'
  const path = '/api/test-delivery'
  await call('GET', undefined, 'a', 405, path)
  await call('POST', { to: 'other@fixture.school' }, 'a', 422, path)
  await call('POST', { subject: 'override' }, 'a', 422, path)
  await call('POST', { preview: true }, 'a', 422, path)
  assert.equal(provider.length, 0)
  t.mock.method(Date, 'now', () => Date.parse('2030-01-01T12:00:00Z'))
  const check = () => call('POST', {}, 'a', 200, path)
  const result = await check()
  assert.equal(result.accepted, true)
  assert.match(result.code, /^[A-F0-9]{8}$/)
  assert.deepEqual(await check(), result)
  assert.equal(provider.length, 2)
  const first = provider[0]
  assert.equal(first.url, 'https://api.resend.com/emails')
  assert.equal(first.redirect, 'manual')
  assert.equal(first.headers['User-Agent'], 'Achieva/1.0')
  assert.equal(first.headers['Idempotency-Key'], provider[1].headers['Idempotency-Key'])
  assert.equal(first.body, provider[1].body)
  assert.equal(first.headers.Authorization, 'Bearer test-fixture')
  const message = JSON.parse(first.body)
  assert.deepEqual(message.to, ['owner@fixture.school'])
  assert.equal(message.subject, 'Achieva delivery test ' + result.code)
  assert.ok(message.text.includes(result.code))
  assert.doesNotMatch(first.body, /example\.com|exam|risk|grade|BIO 115|test-fixture/i)
  assert.equal(db.prepare('SELECT count(*) AS n FROM workspaces').get().n, 0)
  const state = await call()
  assert.equal(state.emailConfigured, false)
  assert.equal(state.deliverySetup.testOnly, true)
  assert.equal(state.deliverySetup.inbox, 'o•••@fixture.school')
  assert.doesNotMatch(JSON.stringify(state), /owner@fixture.school|test-fixture|onboarding@resend/)
  state.data.emailEnabled = true
  await call('PUT', { version: state.version, data: state.data }, 'a', 422)
  assert.equal(provider.length, 2)
})

test('delivery blocks redirects without forwarding credentials or following the new location', async (t) => {
  const { call, env } = harness(t, true)
  env.ACHIEVA_TEST_TO = 'owner@fixture.school'
  for (const status of [301, 302, 303, 307, 308]) {
    const before = globalThis.fetch.mock.callCount()
    globalThis.fetch.mock.mockImplementationOnce(async () =>
      Response.redirect('https://other.invalid/private-location', status),
    )
    const result = await call('POST', {}, 'a', 502, '/api/test-delivery')
    assert.equal(globalThis.fetch.mock.callCount(), before + 1)
    const [url, init] = globalThis.fetch.mock.calls[before].arguments
    assert.equal(url, 'https://api.resend.com/emails')
    assert.equal(init.redirect, 'manual')
    assert.match(result.error, /redirect.*blocked/)
    assert.doesNotMatch(JSON.stringify(result), /other.invalid|private-location|test-fixture/)
  }
})

test('timeout and unreadable delivery receipts remain unconfirmed without automatic retries', async (t) => {
  const { call, env } = harness(t, true)
  env.ACHIEVA_TEST_TO = 'owner@fixture.school'
  const check = () => call('POST', {}, 'a', 502, '/api/test-delivery')
  globalThis.fetch.mock.mockImplementationOnce(async () => {
    throw new DOMException('sensitive provider details', 'TimeoutError')
  })
  const timeout = await check()
  assert.match(timeout.error, /timed out.*provider log/)
  globalThis.fetch.mock.mockImplementationOnce(
    async () => new Response('sensitive provider details'),
  )
  const malformed = await check()
  assert.match(malformed.error, /No delivery receipt.*provider log/)
  assert.doesNotMatch(JSON.stringify([timeout, malformed]), /sensitive|test-fixture/)
  assert.equal(globalThis.fetch.mock.callCount(), 2)
})

test('delivery check rejects missing settings, missing sessions, invalid inboxes and student access', async (t) => {
  const { call, env, db, provider } = harness(t)
  const path = '/api/test-delivery'
  await call('POST', {}, 'a', 422, path)
  env.RESEND_API_KEY = 'fixture'
  env.ALERT_FROM = 'sender@fixture.school'
  await call('POST', {}, 'a', 422, path)
  env.ACHIEVA_TEST_TO = 'owner@fixture.school, second@fixture.school'
  await call('POST', {}, 'a', 422, path)
  env.ACHIEVA_TEST_TO = 'owner@fixture.school'
  await call('POST', {}, 'unknown', 401, path)
  db.prepare(
    "UPDATE profile_sessions SET role='student', student_id='st-01' WHERE owner_id='a'",
  ).run()
  await call('POST', {}, 'a', 403, path)
  assert.equal((await call()).deliverySetup, undefined)
  assert.equal(provider.length, 0)
})

test('the instructor test uses Sites identity by default, masks provider errors and leaves the workspace untouched', async (t) => {
  const { call, env, provider, fail } = harness(t, true)
  const initial = await call()
  const request = () =>
    handleApi(
      new Request('https://test.invalid/api/test-delivery', {
        method: 'POST',
        body: '{}',
        headers: {
          ...profileHeader('a'),
          'oai-authenticated-user-email': 'teacher@fixture.school',
        },
      }),
      env,
      'a',
      'Owner',
    )
  const accepted = await request()
  assert.equal(accepted.status, 200)
  assert.deepEqual(JSON.parse(provider[0].body).to, ['teacher@fixture.school'])
  fail()
  const rejection = await request()
  assert.equal(rejection.status, 502)
  assert.doesNotMatch(await rejection.text(), /test-fixture|not exposed|teacher@/)
  for (const id of ['', '  ', 4, null]) {
    globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({ id }))
    assert.equal((await request()).status, 502)
  }
  globalThis.fetch.mock.mockImplementationOnce(async () => {
    throw Error('provider details')
  })
  const unknown = await request()
  assert.equal(unknown.status, 502)
  assert.doesNotMatch(await unknown.text(), /provider details/)
  assert.deepEqual(await call(), initial)
})

test('the instructor task picker retains unsent names on rename and drops them on deletion', async (t) => {
  const { call, put, provider } = harness(t)
  let state = await put({ ...(await call()), data: fixture() })
  const rename = async (title) => {
    state.data.tasks[1].title = title
    state.data.mailTaskTitles = { new: ['Untrusted title'] }
    state = await put(state)
    assert.deepEqual(state, await call())
  }
  await rename('Final exam')
  assert.deepEqual(state.data.mailTaskTitles, { new: ['Internal task name'] })
  assert.ok(state.mail[0].body.includes('Final exam'))
  assert.ok(!state.mail[0].body.includes('Internal task name'))
  await rename('Capstone')
  assert.deepEqual(state.data.mailTaskTitles, { new: ['Internal task name', 'Final exam'] })
  await rename('  FINAL   EXAM ')
  assert.deepEqual(state.data.mailTaskTitles, { new: ['Internal task name', 'Capstone'] })
  state.data.tasks.pop()
  state = await put(state)
  assert.equal(state.data.mailTaskTitles, undefined)
  assert.equal(provider.length, 0)
})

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

test('conditional reads validate the session and compare only the current owner’s version', async (t) => {
  const { call, put, provider } = harness(t, true)
  const initial = await call()
  const current = await put({ ...initial, data: fixture() })
  const other = await call('GET', undefined, 'b')
  const check = (since, status, owner = 'a', session = owner) =>
    call('GET', undefined, owner, status, '/api/state?since=' + since, session)
  assert.notEqual(current.version, other.version)
  assert.equal(await check(current.version, 204), null)
  assert.deepEqual(await check(initial.version, 200), current)
  assert.deepEqual(await check(current.version + 1, 200), current)
  assert.deepEqual(await check(current.version, 200, 'b'), other)
  for (const invalid of ['', '0', '-1', current.version + '.0', current.version + 'xyz']) {
    assert.deepEqual(await check(invalid, 200), current)
  }
  await check(current.version, 401, 'a', 'b')
  await call('POST', {}, 'a', 200, '/api/logout')
  await check(current.version, 401)
  assert.equal(provider.length, 0)
})

test('instructor polls pick up student completion and reopening without exposing mail or sending', async (t) => {
  const { call, put, db, provider } = harness(t, true)
  const data = reviewedMailFixture()
  Object.assign(data.students[0], { id: 'st-01', demo: true, emailOptIn: false })
  for (const grade of data.grades) if (grade.studentId === 'learner') grade.studentId = 'st-01'
  let state = await put({ ...(await call()), data })
  assert.equal(state.mail.length, 4)
  db.prepare("INSERT INTO profile_sessions VALUES (?, ?, 'student', 'st-01', ?)").run(
    'a',
    createHash('sha256').update(grant('student')).digest('hex'),
    Date.parse('2040-01-01T00:00:00Z'),
  )
  const poll = (version, status, session = 'a') =>
    call('GET', undefined, 'a', status, '/api/state?since=' + version, session)
  for (const completed of [['new'], []]) {
    const previous = state.version
    const changes = { fields: { completed: { 'st-01': completed } }, grades: [] }
    await call('PUT', { version: previous, changes }, 'a', 200, '/api/state', 'student')
    state = await poll(previous, 200)
    assert.ok(state.version > previous)
    assert.equal(state.mail.length, 4 - completed.length)
    assert.equal(
      state.mail.some((entry) => entry.studentId === 'st-01' && entry.taskId === 'new'),
      !completed.length,
    )
    assert.equal(await poll(state.version, 204), null)
    const personal = await poll(previous, 200, 'student')
    assert.equal(personal.version, state.version)
    assert.deepEqual(personal.data.completed['st-01'], completed)
    assert.deepEqual(
      personal.data.students.map((s) => s.id),
      ['st-01'],
    )
    assert.deepEqual(personal.mail, [])
    assert.equal(personal.deliverySetup, undefined)
    assert.equal(personal.emailConfigured, false)
    assert.equal(await poll(state.version, 204, 'student'), null)
  }
  // The same version feed carries grade posts, corrections and deletions
  // back to Student Overview without returning any classmate's grades.
  for (const points of [0, 91, null]) {
    const previous = state.version
    state.data.grades = state.data.grades.filter((g) => g.taskId !== 'new')
    state.data.grades.push({ studentId: 'peer', taskId: 'new', points: 77 })
    if (points !== null)
      state.data.grades.push({ studentId: 'st-01', taskId: 'new', points })
    state = await put(state)
    const personal = await poll(previous, 200, 'student')
    assert.equal(personal.version, state.version)
    assert.deepEqual(personal.data.grades, state.data.grades.filter((g) => g.studentId === 'st-01'))
    assert.deepEqual(personal.mail, [])
    assert.equal(await poll(state.version, 204, 'student'), null)
  }
  // A valid grant cannot use the unchanged response to bypass roster removal.
  state.data.students = state.data.students.filter((s) => s.id !== 'st-01')
  state.data.grades = state.data.grades.filter((g) => g.studentId !== 'st-01')
  delete state.data.completed['st-01']
  const removed = await put(state)
  await poll(removed.version, 403, 'student')
  await poll(state.version, 403, 'student')
  assert.equal(await poll(removed.version, 204), null)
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

test('study streaks use server completion times across Student, preview and archive changes', async (t) => {
  const { call, put, db, provider } = harness(t, true)
  let now = Date.parse('2030-07-01T12:00:00Z')
  t.mock.method(Date, 'now', () => now)
  db.prepare("INSERT INTO profile_sessions VALUES (?, ?, 'student', 'st-01', ?)").run(
    'a',
    createHash('sha256').update(grant('student')).digest('hex'),
    Date.parse('2040-01-01T00:00:00Z'),
  )
  const personal = () => call('GET', undefined, 'a', 200, '/api/state', 'student')
  const data = fixture()
  data.students.push({
    ...data.students[0],
    id: 'st-01',
    demo: true,
    email: 'sample@fixture.school',
  })
  const plan = {
    id: 'future',
    studentId: 'st-01',
    courseId: 'c',
    title: 'Review',
    start: '2030-07-07T15:00:00.000Z',
    minutes: 45,
    done: false,
  }
  data.plans = [plan, { ...plan, id: 'peer', studentId: 'learner', done: true }]
  const created = await put({ ...(await call()), data })
  const peer = created.data.plans.find((p) => p.id === 'peer')
  const save = async (record, status = 200) => {
    const { version } = await personal()
    const changes = { fields: { plans: [record] }, grades: [] }
    return call('PUT', { version, changes }, 'a', status, '/api/state', 'student')
  }
  now += 86_400_000
  await save({ ...plan, done: true, completedAt: 'invalid' }, 422)
  const first = { ...plan, done: true, completedAt: new Date(now).toISOString() }
  const result = await save({ ...plan, done: true, completedAt: plan.start })
  assert.deepEqual(result.data.plans, [first])
  assert.deepEqual(result.mail, [])

  // An older client omits completedAt when rescheduling an already completed block.
  now += 86_400_000
  const moved = { ...plan, done: true, start: '2030-07-08T14:00:00.000Z' }
  await save(moved)
  let state = await call()
  const mine = () => state.data.plans.find((p) => p.id === plan.id)
  assert.deepEqual(mine(), { ...moved, completedAt: first.completedAt })
  assert.deepEqual(state.data.plans.find((p) => p.id === 'peer'), peer)
  mine().completedAt = moved.start
  state.data.courses[0].archived = true
  state = await put(state)
  assert.deepEqual((await personal()).data.plans, [])
  delete state.data.courses[0].archived
  state = await put(state)
  assert.deepEqual((await personal()).data.plans, [{ ...moved, completedAt: first.completedAt }])

  const reopened = await save({ ...mine(), done: false })
  assert.deepEqual(reopened.data.plans, [{ ...moved, done: false }])
  state = await call()
  assert.equal(mine().completedAt, undefined)
  const changes = {
    fields: { plans: [peer, { ...moved, completedAt: first.completedAt }] },
    grades: [],
  }
  await call('PUT', { version: state.version, changes, preview: true })
  const recompleted = { ...moved, completedAt: new Date(now).toISOString() }
  assert.deepEqual((await personal()).data.plans, [recompleted])
  assert.equal(provider.length, 0)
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

test('opt-in, provider setup, sample safeguards, course and task context and permanent task deduplication', async (t) => {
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
  assert.doesNotMatch(sent.body, /Test learner|20%/)
  const envelope = JSON.parse(sent.body)
  assert.doesNotMatch(envelope.subject, /Internal task name|Logic|Test learner/)
  assert.match(envelope.text, /C · Logic · Section A/)
  assert.match(envelope.text, /Internal task name \(Exam\)/)
  assert.equal(envelope.text, state.mail[0].body)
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

test('an open tab recovers a lost final delivery update even when version polling returns 204', async (t) => {
  const { call, put, retry, provider, env, db } = harness(t, true)
  const start = Date.parse('2030-01-01T12:00:00Z')
  let now = start
  t.mock.method(Date, 'now', () => now)
  const data = fixture()
  data.students[0].emailOptIn = true
  data.emailEnabled = true
  data.mailManual = true
  const state = await put({ ...(await call()), data })
  db.exec(`CREATE TRIGGER interrupt BEFORE UPDATE OF mail ON workspaces
    WHEN instr(NEW.mail, '"status":"sent"') > 0
    BEGIN SELECT RAISE(ABORT, 'lost confirmation'); END`)
  const selection = [{ studentId: 'learner', taskId: 'new', status: 'preview' }]
  await call('POST', { version: state.version, selection }, 'a', 503, '/api/send')
  db.exec('DROP TRIGGER interrupt')
  const tab = await call()
  assert.equal(tab.mail[0].status, 'queued')
  assert.ok(!('payloadDigest' in tab.mail[0]))
  assert.equal(tab.mail[0].reservedAt, start)
  const risks = calculateRisks(data, now)
  now += 89_999
  assert.equal(previewsMatch(data, risks, tab.mail), true)
  await retry(tab, 409)
  const fetchProvider = globalThis.fetch
  try {
    // Route the browser's full refresh back through the authenticated API.
    globalThis.fetch = (url, init) => {
      assert.equal(url, '/api/state')
      assert.equal(init.method, 'GET')
      return handleApi(new Request('https://test.invalid' + url, init), env, 'a', 'Owner')
    }
    for (const age of [90_000, 3_600_000, 21_600_000]) {
      now = start + age
      await call('GET', undefined, 'a', 204, '/api/state?since=' + tab.version)
      assert.equal(previewsMatch(data, risks, tab.mail), false)
      const mail = await readUpdatedPreviews(tab, risks, new AbortController().signal, grant('a'))
      assert.equal(mail[0].status, 'failed')
      assert.match(mail[0].error, /interrupted/)
      assert.equal(mail[0].id, tab.mail[0].id)
      assert.equal(previewsMatch(data, risks, mail), true)
      assert.deepEqual(mail, (await call()).mail)
    }
  } finally {
    globalThis.fetch = fetchProvider
  }
  assert.equal(provider.length, 1)
  assert.equal((await retry(tab)).mail[0].status, 'sent')
  assert.equal(provider.length, 2)
  assert.equal(provider[0].headers['Idempotency-Key'], provider[1].headers['Idempotency-Key'])
  assert.equal(provider[0].body, provider[1].body)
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

for (const initialStatus of ['sent', 'failed']) {
  test(`re-enrollment preserves a ${initialStatus} attempt without automatic redelivery`, async (t) => {
    const { call, put, retry, provider, fail, succeed, storedMail } = harness(t, true)
    const data = fixture()
    data.courses.push({ ...data.courses[0], id: 'other', code: 'B' })
    data.students[0].courseIds.push('other')
    data.students[0].emailOptIn = true
    data.emailEnabled = true
    if (initialStatus === 'failed') fail()
    let state = await put({ ...(await call()), data })
    const original = state.mail[0]
    assert.equal(original.status, initialStatus)
    assert.equal(provider.length, 1)
    succeed()

    state.data.students[0].courseIds = ['other']
    state.data.grades = []
    state = await put(state)
    assert.deepEqual(state.mail, [])
    assert.deepEqual(await call(), state)
    assert.equal(storedMail()[0].id, original.id)
    await call('POST', { id: original.id, version: state.version }, 'a', 422, '/api/retry')

    // An enrollment after the deadline still cannot reveal old task mail.
    state.data.students[0].courseIds.push('c')
    state.data.students[0].enrolledAt = { c: '2051-01-01T00:00:00Z' }
    state = await put(state)
    assert.deepEqual(state.mail, [])
    delete state.data.students[0].enrolledAt
    state = await put(state)
    state.data.grades = data.grades
    state = await put(state)
    assert.deepEqual(state.mail, [original])
    assert.deepEqual(await call(), state)
    assert.equal(provider.length, 1)
    if (initialStatus === 'failed') {
      state = await retry(state)
      assert.equal(provider.length, 2)
      assert.equal(provider[1].headers['Idempotency-Key'], provider[0].headers['Idempotency-Key'])
      assert.equal(provider[1].body, provider[0].body)
    }
    assert.equal(state.mail[0].status, 'sent')
    state.data.students[0].courseIds = ['other']
    state.data.grades = []
    state = await put(state)
    assert.deepEqual(state.mail, [])
    if (initialStatus === 'failed') state.data.students = []
    else state.data.tasks = []
    state = await put(state)
    assert.deepEqual(state.mail, [])
    assert.deepEqual(storedMail(), [])
  })
}

test('a returning High alert wakes once after grade changes without re-sending email', async (t) => {
  const { call, put, provider } = harness(t, true)
  let now = Date.parse('2030-01-01T00:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const d = fixture()
  d.emailEnabled = d.students[0].emailOptIn = true
  const key = 'risk:learner:new'
  const due = 'due:learner:new'
  d.dismissed = [due, key]
  d.riskReadAt = { [key]: 1e15 }
  let state = await put({ ...(await call()), data: d })
  const item = () => alertsFor(state.data, 'learner', calculateRisks(state.data), now)[0]
  assert.equal(item().read, true)
  assert.deepEqual(state.data.riskReadAt, { [key]: now })
  const first = now
  now += 1000
  state.data.grades[0].points = 3
  state = await put(state)
  assert.equal(item().read, true)
  assert.deepEqual(state.data.riskReadAt, { [key]: first })
  state.data.grades[0].points = 10
  state = await put(state)
  assert.equal(item(), undefined)
  assert.deepEqual(state.data.dismissed, [due])
  state.data.grades[0].points = 3
  state = await put(state)
  assert.equal(item().read, false)
  assert.equal(state.data.riskReadAt, undefined)
  state.data.dismissed.push(key)
  state = await put(state)
  assert.equal(item().read, true)
  assert.deepEqual(state.data.riskReadAt, { [key]: now })
  state.data.grades.push({ studentId: 'learner', taskId: 'new', points: 0 })
  state = await put(state)
  state.data.grades.pop()
  state = await put(state)
  assert.equal(item().read, false)
  assert.deepEqual(state.data.dismissed, [due])
  assert.equal(provider.length, 1)
  assert.equal(state.mail[0].status, 'sent')
})

test('student completion and reopening affect only the matching risk and preserve peers', async (t) => {
  const { call, put, db, provider } = harness(t, true)
  const data = reviewedMailFixture()
  Object.assign(data.students[0], { id: 'st-01', demo: true, emailOptIn: false })
  for (const grade of data.grades) if (grade.studentId === 'learner') grade.studentId = 'st-01'
  db.prepare("INSERT INTO profile_sessions VALUES (?, ?, 'student', 'st-01', ?)").run(
    'a',
    createHash('sha256').update(grant('student')).digest('hex'),
    Date.parse('2040-01-01T00:00:00Z'),
  )
  const key = 'risk:st-01:new'
  const peer = 'risk:peer:new'
  const due = 'due:st-01:new'
  const other = 'risk:st-01:new-b'
  data.dismissed = [peer]
  const initial = await put({ ...(await call()), data })
  let state = await call('GET', undefined, 'a', 200, '/api/state', 'student')
  const edit = async (fields, status = 200) => {
    const changes = { fields, grades: [] }
    const result = await call('PUT', { version: state.version, changes }, 'a', status, '/api/state', 'student')
    if (status === 200) state = result
  }
  assert.equal(state.data.riskReadAt, undefined)
  await edit({ riskReadAt: { [peer]: Date.now() } }, 403)
  await edit({ dismissed: [peer] }, 403)
  await edit({ dismissed: [due, key, other] })
  assert.deepEqual(Object.keys(state.data.riskReadAt), [key, other])
  await edit({ completed: { 'st-01': ['new'] } })
  assert.deepEqual(state.data.dismissed, [due, other])
  await edit({ completed: { 'st-01': [] } })
  const items = alertsFor(state.data, 'st-01', calculateRisks(state.data), Date.now())
  assert.equal(items.find((a) => a.id === key).read, false)
  assert.equal(items.find((a) => a.id === other).read, true)
  assert.deepEqual(state.mail, [])
  const owner = await call()
  assert.deepEqual(owner.data.dismissed, [peer, due, other])
  assert.equal(owner.data.riskReadAt[peer], initial.data.riskReadAt[peer])
  assert.equal(provider.length, 0)
})

test('clock-only High reentry wakes an idle tab and can be marked read again', async (t) => {
  const { call, put, provider } = harness(t)
  const first = Date.parse('2030-01-01T00:00:00Z')
  let now = first
  t.mock.method(Date, 'now', () => now)
  const d = fixture()
  const key = 'risk:learner:new'
  d.dismissed = [key]
  d.grades[0].points = 5
  for (const [id, offset, points] of [['dip', 1000, 10], ['rise', 2000, 2], ['still', 3000, 2]]) {
    d.tasks.push({ ...d.tasks[0], id, due: new Date(first + offset).toISOString() })
    d.grades.push({ ...d.grades[0], taskId: id, points })
  }
  const saved = await put({ ...(await call()), data: d })
  const tab = () => {
    const { data, risks } = riskSnapshot(saved.data, now)
    return alertsFor(data, 'learner', risks, now)[0]
  }
  assert.equal(tab().read, true)
  now = first + 1000
  assert.equal(tab(), undefined)
  assert.deepEqual((await call()).data.dismissed, [])
  now = first + 2000
  assert.equal(tab().read, false)
  let current = await call()
  assert.equal(current.version, saved.version)
  assert.deepEqual(current.data.dismissed, [])
  assert.deepEqual(saved.data.dismissed, [key])
  current.data.dismissed.push(key)
  current = await put(current)
  assert.deepEqual(current.data.riskReadAt, { [key]: now })
  now = first + 3000
  assert.deepEqual((await call()).data.dismissed, [key])
  assert.equal(provider.length, 0)
})

test('legacy High reads survive unrelated edits until eligibility actually changes', async (t) => {
  const { call, put, db } = harness(t)
  const d = fixture()
  d.dismissed = ['risk:learner:new']
  const saved = await put({ ...(await call()), data: d })
  delete saved.data.riskReadAt
  db.prepare('UPDATE workspaces SET payload = ? WHERE owner_id = ?').run(
    JSON.stringify(saved.data),
    'a',
  )
  const current = await call()
  assert.deepEqual(current.data.dismissed, d.dismissed)
  current.data.preferences['learner:target'] = '10'
  const updated = await put(current)
  assert.deepEqual(updated.data.dismissed, d.dismissed)
  assert.ok(updated.data.riskReadAt[d.dismissed[0]])
  updated.data.grades[0].points = 10
  assert.deepEqual((await put(updated)).data.dismissed, [])
})

for (const kind of ['risk', 'due']) {
  test(`a changed deadline reopens only that task’s ${kind} alert`, async (t) => {
    const { call, put, provider } = harness(t, true)
    const now = Date.parse('2030-01-01T08:00:00Z')
    t.mock.method(Date, 'now', () => now)
    const data = fixture()
    data.tasks[1].due = '2030-01-02T08:00:00Z'
    data.students[0].emailOptIn = true
    data.emailEnabled = true
    if (kind === 'due') data.grades[0].points = 10
    const other = ['risk:learner:past', 'due:learner:past']
    data.dismissed = [...other, 'due:learner:new', 'risk:learner:new']
    let state = await put({ ...(await call()), data })
    const readAlert = () => {
      const [item] = alertsFor(state.data, 'learner', calculateRisks(state.data), now)
      assert.equal(item.type, kind)
      assert.equal(item.at, state.data.tasks[1].due)
      return item.read
    }
    assert.equal(readAlert(), true)
    state.data.tasks[1].due = '2030-01-02T03:00:00-05:00'
    state = await put(state)
    assert.equal(readAlert(), true)
    state.data.tasks[1].due = '2030-01-02T10:00:00Z'
    state.data.tasks[1].title = 'Rescheduled exam'
    state = await put(state)
    assert.equal(readAlert(), false)
    assert.deepEqual(state.data.dismissed, other)
    assert.deepEqual(await call(), state)
    state.data.dismissed.push(kind + ':learner:new')
    state = await put(state)
    assert.equal(readAlert(), true)
    assert.equal(provider.length, kind === 'risk' ? 1 : 0)
  })
}

for (const last of ['consent', 'delivery']) {
  test(
    'enabling ' + last + ' leaves the overdue backlog in preview and sends only future reminders',
    async (t) => {
      const { call, put, provider } = harness(t, true)
      let now = Date.parse('2030-01-01T10:00:00Z')
      t.mock.method(Date, 'now', () => now)
      const data = fixture()
      // More old tasks than the send limit, including one exactly at the cutoff.
      for (let i = 0; i < 10; i++) {
        data.tasks.push({
          ...data.tasks[1],
          id: 'overdue-' + i,
          due: new Date(now - i * 3600000).toISOString(),
        })
      }
      data.emailEnabled = last === 'consent'
      data.students[0].emailOptIn = last === 'delivery'
      let state = await put({ ...(await call()), data })
      assert.equal(state.mail.length, 11)
      assert.equal(provider.length, 0)
      now += 1000
      state.data.students[0].emailOptIn = true
      state.data.emailEnabled = true
      state = await put(state)
      assert.equal(provider.length, 1)
      assert.match(JSON.parse(provider[0].body).text, /2050/)
      assert.equal(state.mail.find((m) => m.taskId === 'new').status, 'sent')
      const overdue = state.mail.filter((m) => m.taskId.startsWith('overdue-'))
      assert.equal(overdue.length, 10)
      for (const m of overdue) {
        assert.equal(m.status, 'preview')
        assert.equal(m.retryBlocked, true)
        assert.match(m.error, /deadline has passed/)
      }
      assert.deepEqual(await call(), state)
      assert.equal((await put(state)).mail.length, 11)
      assert.equal(provider.length, 1)
    },
  )
}

test('rescheduled unsent preview becomes eligible again with the new deadline, preserving sent history', async (t) => {
  const { call, put, provider } = harness(t, true)
  let now = Date.parse('2030-01-01T10:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const data = fixture()
  data.students[0].emailOptIn = true
  data.emailEnabled = true
  data.tasks[1].due = '2030-01-01T05:00:00-05:00'
  let state = await put({ ...(await call()), data })
  assert.equal(state.mail[0].status, 'preview')
  assert.equal(state.mail[0].retryBlocked, true)
  assert.equal(provider.length, 0)
  state.data.tasks[1].due = '2030-01-01T10:05:00Z'
  state = await put(state)
  assert.equal(state.mail[0].status, 'sent')
  assert.equal(state.mail[0].retryBlocked, undefined)
  assert.equal(state.mail[0].error, undefined)
  assert.match(JSON.parse(provider[0].body).text, /10:05:00 UTC/)
  now += 600000
  assert.deepEqual((await put(state)).mail, state.mail)
  assert.equal(provider.length, 1)
})

test('a failed attempt cannot be retried at the deadline or replayed with a stale deadline', async (t) => {
  const { call, put, retry, provider, fail, succeed } = harness(t, true)
  let now = Date.parse('2030-01-01T10:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const data = fixture()
  data.emailEnabled = true
  data.students[0].emailOptIn = true
  data.tasks[1].due = new Date(now + 60000).toISOString()
  fail()
  let state = await put({ ...(await call()), data })
  assert.equal(state.mail[0].status, 'failed')
  succeed()
  now += 60000
  assert.match((await retry(state, 422)).error, /deadline has passed/)
  state = await call()
  assert.equal(state.mail[0].retryBlocked, true)
  assert.equal(state.mail[0].status, 'failed')
  assert.match(state.mail[0].error, /deadline has passed/)
  state.data.tasks[1].due = new Date(now + 3600000).toISOString()
  state = await put(state)
  assert.equal(state.mail[0].retryBlocked, true)
  assert.match((await retry(state, 422)).error, /task changed/)
  assert.deepEqual(await call(), state)
  assert.equal(provider.length, 1)
})

test('a database claim crossing the deadline stops both new deliveries and retries before the provider', async (t) => {
  const { env, provider } = harness(t, true)
  const due = Date.parse('2030-01-01T10:00:00Z')
  t.mock.method(Date, 'now', () => due)
  const data = fixture()
  data.emailEnabled = true
  data.students[0].emailOptIn = true
  data.tasks[1].due = new Date(due).toISOString()
  const [preview] = reconcile(data, [], false, undefined, due - 1000)
  for (const status of ['preview', 'failed']) {
    const retry = status === 'failed' ? preview.id : undefined
    const [entry] = reconcile(data, [{ ...preview, status }], true, retry, due - 1)
    assert.equal(entry.status, 'queued')
    await deliver(entry, env)
    assert.equal(entry.status, status)
    assert.equal(entry.retryBlocked, true)
    assert.match(entry.error, /deadline has passed/)
    for (const key of ['reservedAt', 'sendBefore', 'retrying']) assert.ok(!(key in entry))
  }
  assert.equal(provider.length, 0)
})

test('legacy malformed addresses cannot queue live messages', () => {
  const data = fixture()
  data.students[0].emailOptIn = true
  data.students[0].email = 'malformed'
  data.emailEnabled = true
  assert.equal(reconcile(data, [], true)[0].status, 'preview')
})

test('competing saves send once and sender removal does not block unrelated changes', async (t) => {
  const { call, put, provider, env } = harness(t, true)
  const state = await call()
  state.data = fixture()
  state.data.emailEnabled = true
  state.data.students[0].emailOptIn = true
  const request = () =>
    handleApi(
      new Request('https://test.invalid/api/state', {
        method: 'PUT',
        headers: profileHeader('a'),
        body: JSON.stringify(state),
      }),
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
  const last = state.mail.find((m) => m.status === 'waiting')
  assert.ok(last)
  assert.equal(last.error, undefined)
  state = await put(state)
  assert.equal(provider.length, 8)
  assert.deepEqual(await call(), state)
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

test('email checks protect consent and reject malformed student addresses', async (t) => {
  const { call, put, provider } = harness(t, true)
  let state = await call()
  const data = fixture()
  data.students[0].email = 'student..one@fixture.school'
  await put({ ...state, data }, 422)
  data.students[0].email = 'Student+1@fixture.school'
  data.students[0].emailOptIn = true
  state = await put({ ...state, data })
  state.data.students[0].email = 'student+1@fixture.school'
  state = await put(state)
  assert.equal(state.data.students[0].emailOptIn, true)
  state.data.students[0].email = 'student+2@fixture.school'
  await put(state, 422)
  state.data.students[0].emailOptIn = false
  state = await put(state)
  assert.equal(state.data.students[0].emailOptIn, false)
  assert.equal(provider.length, 0)
})

test('earlier malformed addresses allow unrelated saves but cannot enable delivery', () => {
  const before = fixture()
  before.students[0].email = 'old..record@fixture.school'
  const after = structuredClone(before)
  after.grades[0].points = 3
  assert.doesNotThrow(() => validate(after, before))
  after.students[0].emailOptIn = true
  assert.throws(() => validate(after, before), /valid student email/)
  before.students[0].emailOptIn = true
  after.emailEnabled = true
  assert.doesNotThrow(() => validate(after, before))
  assert.ok(reconcile(after, [], true).every((entry) => entry.status === 'preview'))
})

test('delivery counts and server eligibility agree for samples, placeholders and opted-in addresses', () => {
  const data = fixture()
  const learner = { ...data.students[0], emailOptIn: true }
  const students = [
    learner,
    { ...learner, email: 'sample@EXAMPLE.COM' },
    { ...learner, email: 'sample@math.university.edu' },
    { ...learner, email: 'old..address@fixture.school' },
    { ...learner, id: 'st-12' },
    { ...learner, demo: true },
    { ...learner, emailOptIn: false },
  ]
  assert.deepEqual(deliveryCounts(students, data.courses), { optedIn: 6, eligible: 1 })
  assert.deepEqual(deliveryCounts(students.slice(1), data.courses), { optedIn: 5, eligible: 0 })
  for (const student of students) {
    const record = {
      ...data,
      students: [student],
      emailEnabled: true,
      grades: [{ ...data.grades[0], studentId: student.id }],
    }
    assert.equal(deliveryExclusion(student) === null, student === learner)
    const [entry] = reconcile(record, [], true)
    assert.equal(entry.status, student === learner ? 'queued' : 'preview')
  }
})

test('aged overflow waits for review and gets a full retry window starting at its first attempt', async (t) => {
  const { call, put, provider, fail, succeed } = harness(t, true)
  const hour = 3_600_000
  let now = Date.parse('2030-01-01T10:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const data = fixture()
  data.students[0].emailOptIn = true
  for (let i = 0; i < 9; i++) {
    data.tasks.push({ ...data.tasks[1], id: 'exam' + i })
  }
  let state = await put({ ...(await call()), data })
  const createdAt = state.mail[0].createdAt
  assert.equal(state.mail.length, 10)
  now += 24 * hour
  state.data.emailEnabled = true
  state = await put(state)
  const waiting = state.mail.filter((m) => m.status === 'waiting')
  assert.equal(waiting.length, 2)
  assert.equal(provider.length, 8)
  assert.equal(waiting[0].createdAt, createdAt)
  assert.equal(previewsMatch(state.data, calculateRisks(state.data), state.mail), true)
  assert.deepEqual(await call(), state)
  now += 24 * hour
  const send = (entry, status = 200) =>
    call('POST', { id: entry.id, version: state.version }, 'a', status, '/api/retry')
  const find = (entry) => state.mail.find((m) => m.id === entry.id)
  state.data.students[0].emailOptIn = false
  state = await put(state)
  await send(waiting[0], 422)
  state.data.students[0].emailOptIn = true
  state = await put(state)
  assert.equal(provider.length, 8)
  assert.equal(retryExpired(find(waiting[0]), now), false)
  fail()
  for (const entry of waiting) {
    state = await send(entry)
    assert.equal(find(entry).status, 'failed')
    assert.equal(find(entry).createdAt, createdAt)
    assert.equal(find(entry).firstAttemptAt, new Date(now).toISOString())
    assert.equal(find(entry).fromWaiting, undefined)
  }
  succeed()
  now += 23 * hour - 1
  assert.equal(retryExpired(find(waiting[0]), now), false)
  state = await send(waiting[0])
  assert.equal(find(waiting[0]).status, 'sent')
  assert.equal(provider[8].headers['Idempotency-Key'], provider[10].headers['Idempotency-Key'])
  assert.equal(provider[8].body, provider[10].body)
  now++
  assert.equal(retryExpired(find(waiting[1]), now), true)
  assert.match((await send(waiting[1], 422)).error, /retry window has ended/)
  await send(waiting[0], 422)
  assert.equal(provider.length, 11)
})

test('only a known V6 batch overflow can be reclaimed after 23 hours', async (t) => {
  const { env, provider } = harness(t, true)
  const now = Date.parse('2030-01-01T10:00:00Z')
  const data = fixture()
  data.students[0].emailOptIn = true
  data.emailEnabled = true
  data.tasks[1].due = new Date(now + 1000).toISOString()
  const [preview] = reconcile(data, [], false, undefined, now - 86_400_000)
  const old = {
    ...preview,
    status: 'failed',
    error: 'Sending limit for this update reached. Retry this message individually.',
  }
  const interrupted = {
    ...old,
    error: 'Delivery confirmation was interrupted. Check the provider log before retrying.',
  }
  assert.throws(() => reconcile(data, [interrupted], true, old.id, now), /retry window has ended/)
  assert.equal(reconcile(data, [old], false, undefined, now)[0].status, 'waiting')
  assert.equal(reconcile(data, [old], true, undefined, now)[0].status, 'waiting')
  const [claim] = reconcile(data, [old], true, old.id, now)
  assert.equal(claim.status, 'queued')
  assert.equal(claim.id, old.id)
  assert.equal(claim.createdAt, preview.createdAt)
  assert.equal(claim.firstAttemptAt, new Date(now).toISOString())
  assert.equal(claim.error, undefined)
  t.mock.method(Date, 'now', () => now + 1000)
  await deliver(claim, env)
  assert.equal(provider.length, 0)
  assert.equal(claim.status, 'waiting')
  assert.equal(claim.retryBlocked, true)
  assert.throws(() => reconcile(data, [claim], true, claim.id), /deadline has passed/)
})

test('grade entry stores the server estimate once, preserves it through edits and forgets it on deletion', async (t) => {
  const { call, put, provider } = harness(t)
  let now = Date.parse('2030-07-01T12:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const forged = { model: 'fake', at: '2001-01-01T00:00:00Z', probability: 0.111 }
  const data = fixture()
  const target = { studentId: 'learner', taskId: 'new', points: 95, riskAtEntry: forged }
  const estimate = (d) => calculateRisks(d, now).find((r) => r.taskId === 'new').probability
  const prior = estimate(data)
  data.grades.push(target)
  let state = await put({ ...(await call()), data })
  const first = state.data.grades[1].riskAtEntry
  assert.deepEqual(first, { at: new Date(now).toISOString(), probability: prior, model: 'v7' })
  assert.equal(state.data.grades[0].riskAtEntry.at, first.at)
  assert.deepEqual((await call()).data.grades[1].riskAtEntry, first)

  now += 86_400_000
  state.data.grades[0].points = 10
  state.data.grades[1] = { ...target, points: 65 }
  state.data.grades.reverse()
  state = await put(state)
  assert.notEqual(estimate(state.data), first.probability)
  assert.deepEqual(state.data.grades[0].riskAtEntry, first)
  delete state.data.grades[0].riskAtEntry
  state = await put(state)
  assert.deepEqual((await call()).data.grades[0].riskAtEntry, first)

  state.data.grades.shift()
  state = await put(state)
  assert.equal((await call()).data.grades.length, 1)
  const replacement = estimate(state.data)
  state.data.grades.push({ ...target, riskAtEntry: first })
  state = await put(state)
  assert.deepEqual(state.data.grades[1].riskAtEntry, {
    at: new Date(now).toISOString(),
    probability: replacement,
    model: 'v7',
  })
  assert.equal(provider.length, 0)
})

test('legacy grades remain unsnapshotted, even after a client tries to invent their history', async (t) => {
  const { call, put } = harness(t)
  const state = await call()
  assert.ok(state.data.grades.length)
  assert.ok(state.data.grades.every((g) => !('riskAtEntry' in g)))
  state.data.grades[0].points = 0
  state.data.grades[0].riskAtEntry = { at: '2001-01-01T00:00:00Z', model: 'v7', probability: 0.9 }
  state.data.grades[1].riskAtEntry = 'bogus'
  const changed = await put(state)
  assert.ok(changed.data.grades.every((g) => !('riskAtEntry' in g)))
  assert.deepEqual(changed, await call())
})

test('a prior workspace grows beyond 7,000 grades, survives reload, edit, delete and concurrent writers', async (t) => {
  const { call, put, db, provider } = harness(t)
  const { workspaceUpdate } = await import('../src/academic/workspace-update.ts')
  const first = await call()
  const other = await call('GET', undefined, 'b')
  const demo = fixture()
  demo.students = Array.from({ length: 200 }, (_, i) => ({
    ...demo.students[0],
    id: crypto.randomUUID(),
    name: 'Test Student ' + i,
    email: 'learner' + i + '@example.org',
    enrolledAt: { c: '2019-01-01T00:00:00Z' },
  }))
  demo.tasks = Array.from({ length: 36 }, (_, i) => ({
    ...demo.tasks[0],
    id: crypto.randomUUID(),
    title: 'Quiz ' + i,
    due: new Date(Date.UTC(2020, 0, i + 1)).toISOString(),
    maxPoints: 100,
  }))
  const all = demo.tasks.flatMap((task) =>
    demo.students.map((s) => ({ taskId: task.id, studentId: s.id, points: 90 })),
  )
  demo.grades = all.slice(0, 6973)
  let saved = await put({ ...first, data: demo })
  async function edit(update, max = 4096) {
    const next = structuredClone(saved.data)
    update(next)
    const changes = workspaceUpdate(saved.data, next)
    const body = { version: saved.version, changes }
    assert.ok(Buffer.byteLength(JSON.stringify(body)) < max)
    saved = await call('PUT', body)
    assert.deepEqual(await call(), saved)
  }
  await edit((d) => d.grades.push(all[6973]), 256)
  assert.equal(saved.data.grades.length, 6974)
  await edit((d) => d.grades.push(...all.slice(6974, 7000)))
  assert.equal(saved.data.grades.length, 7000)
  assert.ok(saved.storage.usedBytes > 1_500_000)
  await edit((d) => d.grades.push(...all.slice(7000)), 20_000)
  assert.equal(saved.data.grades.length, 7200)
  assert.ok(saved.data.grades.every((g) => g.riskAtEntry?.model))
  const pages = () =>
    db.prepare('SELECT part,content FROM workspace_parts WHERE owner_id=? ORDER BY part').all('a')
  assert.ok(pages().length > 1)
  assert.ok(pages().every((p) => Buffer.byteLength(p.content) < 800_000))
  const historical = saved.data.grades[0].riskAtEntry
  const oldPages = pages()
  await edit((d) => {
    d.grades[0].points = 80
  }, 256)
  assert.deepEqual(saved.data.grades[0].riskAtEntry, historical)
  assert.deepEqual(pages().slice(1), oldPages.slice(1))
  const latest = await call()
  const outcomes = await Promise.all(
    [50, 60].map(async (points) => {
      const draft = structuredClone(latest.data)
      draft.grades[1].points = points
      const body = JSON.stringify({
        version: latest.version,
        changes: workspaceUpdate(latest.data, draft),
      })
      const req = new Request('https://test.invalid/api/state', {
        method: 'PUT',
        headers: profileHeader('a'),
        body,
      })
      const reply = await handleApi(req, { DB: localDatabase(db) }, 'a', 'Owner')
      return { status: reply.status, data: await reply.json() }
    }),
  )
  assert.deepEqual(outcomes.map((x) => x.status).sort(), [200, 409])
  saved = outcomes.find((x) => x.status === 200).data
  assert.deepEqual(await call(), saved)
  assert.deepEqual(await call('GET', undefined, 'b'), other)
  assert.equal(provider.length, 0)
  // Force the final statement to fail after page mutations. Neither the header
  // nor the modified pages may leak out of the failed transaction.
  db.exec(
    "CREATE TRIGGER abort_header BEFORE UPDATE ON workspaces BEGIN SELECT RAISE(ABORT,'rollback test'); END",
  )
  const changed = structuredClone(saved.data)
  changed.grades[0].points = 0
  const update = { version: saved.version, changes: workspaceUpdate(saved.data, changed) }
  await call('PUT', update, 'a', 503)
  assert.deepEqual(await call(), saved)
  db.exec('DROP TRIGGER abort_header')
  await edit((d) => {
    d.grades.shift()
  })
  assert.equal(saved.data.grades.length, 7199)
  await edit((d) => {
    d.grades = []
  }, 700_000)
  assert.equal(saved.data.grades.length, 0)
  assert.deepEqual(pages(), [])
  assert.deepEqual(await call('GET', undefined, 'b'), other)
})

test('versioned changes validate pairs, enrollment and fields before updating anything', async (t) => {
  const { call, put } = harness(t)
  const { workspaceUpdate } = await import('../src/academic/workspace-update.ts')
  const first = await call()
  const state = await put({ ...first, data: fixture() })
  const grade = ['learner', 'past', 0]
  for (const changes of [
    { fields: {}, grades: [grade, grade] },
    { fields: {}, grades: [['ghost', 'past', 0]] },
    { fields: {}, grades: [['learner', 'new', null]] },
    { fields: {}, grades: [['learner', 'past', 11]] },
    { fields: { mail: [] }, grades: [] },
    { fields: { grades: [] }, grades: [] },
    { fields: { tasks: [] }, grades: [] },
    { fields: {}, grades: [['learner', 'past', 0, {}]] },
  ]) {
    await call('PUT', { version: state.version, changes }, 'a', 422)
  }
  assert.deepEqual(await call(), state)
  const next = structuredClone(state.data)
  next.grades[0].points = 0
  next.students[0].name = 'Updated'
  next.preferences.active = 'yes'
  next.completed.learner = ['new']
  next.dismissed = ['risk:learner:new']
  const updated = await call('PUT', {
    version: state.version,
    changes: workspaceUpdate(state.data, next),
  })
  assert.deepEqual(updated.data, next)
  assert.deepEqual(await call(), updated)
})

test('large Unicode records and paged outbox survive failed delivery, retry and shrinking', async (t) => {
  const { call, put, fail, succeed, provider, db, retry } = harness(t, true)
  const data = fixture()
  data.emailEnabled = true
  data.students[0].emailOptIn = true
  const text = '📚分数'
  data.preferences = Object.fromEntries(
    Array.from({ length: 175 }, (_, i) => ['setting' + i, text.repeat(850)]),
  )
  fail()
  let state = await put({ ...(await call()), data })
  assert.equal(state.mail[0].status, 'failed')
  assert.deepEqual(await call(), state)
  assert.deepEqual(state.data.preferences, data.preferences)
  succeed()
  state = await retry(state)
  assert.equal(state.mail[0].status, 'sent')
  assert.deepEqual(await call(), state)
  assert.equal(provider.length, 2)
  assert.equal(provider[0].headers['Idempotency-Key'], provider[1].headers['Idempotency-Key'])
  const small = structuredClone(state)
  small.data.preferences = {}
  const shrunk = await put(small)
  assert.deepEqual(shrunk.mail, state.mail)
  assert.deepEqual(await call(), shrunk)
  assert.equal(db.prepare('SELECT count(*) AS n FROM workspace_parts').get().n, 0)
  assert.equal(provider.length, 2)
})

test('storage warning threshold and hard limit apply to actual UTF-8 bytes and preserve prior data', async (t) => {
  const { call, put, provider } = harness(t)
  const data = fixture()
  const chunk = '分'.repeat(3600)
  data.preferences = Object.fromEntries(Array.from({ length: 600 }, (_, i) => ['p' + i, chunk]))
  let state = await put({ ...(await call()), data })
  assert.ok(state.storage.usedBytes >= 0.8 * state.storage.maxBytes)
  assert.equal(state.storage.maxBytes, 8_000_000)
  assert.deepEqual(await call(), state)
  // The request alone fits. The server must budget against the merged workspace.
  const d = structuredClone(data)
  d.preferences = {}
  d.plans = Array.from({ length: 3500 }, (_, i) => ({
    id: 'p' + i,
    studentId: 'learner',
    title: '文'.repeat(150),
    courseId: 'c',
    start: '2027-01-01T04:00:00Z',
    minutes: 10,
    done: false,
  }))
  const changes = { fields: { plans: d.plans }, grades: [] }
  const failed = await call('PUT', { version: state.version, changes }, 'a', 413)
  assert.match(failed.error, /8 MB/)
  assert.deepEqual(await call(), state)
  assert.equal(provider.length, 0)
})

test('archiving retains academic history, retires previews and removes cross-course load until restored', async (t) => {
  const { call, put, provider } = harness(t)
  const { workspaceUpdate } = await import('../src/academic/workspace-update.ts')
  const data = fixture()
  data.courses.push({ ...data.courses[0], code: 'M', id: 'm' })
  data.students[0].courseIds.push('m')
  data.tasks.push({ ...data.tasks[1], id: 'other', courseId: 'm' })
  let state = await put({ ...(await call()), data })
  const before = calculateRisks(state.data)
  assert.equal(before.find((r) => r.taskId === 'other').factors.load, 1)
  assert.ok(state.mail.some((m) => m.taskId === 'new'))
  const edit = async (change, status = 200) => {
    const draft = structuredClone(state.data)
    change(draft)
    return call(
      'PUT',
      { version: state.version, changes: workspaceUpdate(state.data, draft) },
      'a',
      status,
    )
  }
  await edit((d) => (d.courses[0].archived = 'no'), 422)
  const original = structuredClone(state.data)
  state = await edit((d) => (d.courses[0].archived = true))
  const risks = calculateRisks(state.data)
  assert.deepEqual(
    risks.map((r) => r.taskId),
    ['other'],
  )
  assert.equal(risks[0].factors.load, 0)
  assert.equal(state.mail.length, 0)
  assert.ok(previewsMatch(state.data, risks, state.mail))
  assert.deepEqual(state.data.grades, original.grades)
  assert.deepEqual(state, await call())
  for (const change of [
    (d) => d.students.push({ ...d.students[0], id: 'new', email: 'other@example.org' }),
    (d) => d.tasks.push({ ...d.tasks[0], id: 'extra' }),
    (d) => (d.tasks[0].title = 'Edited'),
    (d) => d.tasks.splice(1, 1),
    (d) => d.grades.push({ studentId: 'learner', taskId: 'new', points: 0 }),
    (d) => (d.grades[0].points = 0),
    (d) => d.grades.pop(),
    (d) => {
      d.students[0].courseIds = ['m']
      d.grades = []
    },
  ]) {
    const rejected = await edit(change, 422)
    assert.match(rejected.error, /Restore the archived section/)
  }
  assert.deepEqual(state, await call())
  state = await edit((d) => delete d.courses[0].archived)
  assert.deepEqual(state.data, original)
  assert.deepEqual(calculateRisks(state.data), before)
  assert.ok(state.mail.some((m) => m.taskId === 'new'))
  assert.equal(provider.length, 0)
})

test('versioned course deletes protect nonempty sections, including archived history, but allow global student deletion', async (t) => {
  const { call, put } = harness(t)
  let state = await put({ ...(await call()), data: fixture() })
  const edit = (fields, grades = [], status = 200) =>
    call('PUT', { version: state.version, changes: { fields, grades } }, 'a', status)
  const archived = { ...state.data.courses[0], archived: true }
  const empty = { ...archived, id: 'empty', code: 'E' }
  state = await edit({ courses: [archived, empty] })
  state = await edit({ courses: [archived] })
  assert.deepEqual(state.data.courses, [archived])
  const clear = [['learner', 'past', null]]
  const rejected = await edit({ courses: [], students: [], tasks: [] }, clear, 422)
  assert.match(rejected.error, /Only empty sections/)
  assert.deepEqual(state, await call())
  state = await edit({ students: [] }, clear)
  assert.equal(state.data.students.length, 0)
  assert.equal(state.data.grades.length, 0)
  assert.equal(state.data.tasks.length, 2)
  await edit({ courses: [], tasks: [] }, [], 422)
  assert.deepEqual(state, await call())
})

test('template saves only refresh previews and leave accepted messages intact', async (t) => {
  const { call, put, provider } = harness(t, true)
  let state = await put({ ...(await call()), data: fixture() })
  state.data.emailEnabled = true
  state.data.students[0].emailOptIn = true
  for (const style of ['plan', 'support', 'checkin']) {
    state.data.mailTemplate = { style, note: '  Office hours\nThursday at noon.  ' }
    state = await put(state)
    assert.equal(provider.length, 0)
    assert.match(state.mail[0].body, /Office hours\nThursday at noon\./)
    assert.match(state.mail[0].body, /contact your instructor/i)
    assert.match(state.mail[0].body, /09:00:00 UTC/)
    assert.deepEqual((await call()).mail, state.mail)
  }
  const before = state.mail[0].body
  const untouched = await put(state)
  assert.equal(untouched.version, state.version)
  assert.equal(provider.length, 0)
  state.data.grades[0].points = 1
  state = await put(state)
  assert.equal(provider.length, 1)
  assert.equal(JSON.parse(provider[0].body).text, before)
  state.data.mailTemplate.note = 'Changed'
  state = await put(state)
  assert.equal(state.mail[0].body, before)
  assert.equal(state.mail[0].status, 'sent')
  for (const invalid of [
    null,
    { style: 'other', note: '' },
    { style: 'plan', note: 'X'.repeat(361) },
    { style: 'checkin', note: 'abc\rdef' },
    { style: 'support', note: '', sender: 'fake' },
  ]) {
    state.data.mailTemplate = invalid
    await put(state, 422)
  }
  assert.equal(provider.length, 1)
})

test('failed reminders with a different template cannot reuse an old delivery key', async (t) => {
  const { call, put, provider, fail, retry } = harness(t, true)
  const data = fixture()
  data.emailEnabled = true
  data.students[0].emailOptIn = true
  fail()
  let state = await put({ ...(await call()), data })
  const original = state.mail[0]
  state.data.mailTemplate = { style: 'support', note: '' }
  state = await put(state)
  assert.equal(state.mail[0].retryBlocked, true)
  assert.equal(state.mail[0].body, original.body)
  await retry(state, 422)
  assert.equal(provider.length, 1)
  assert.ok(original.error)
  assert.equal((await call()).mail[0].failureReason, original.error)
  delete state.data.mailTemplate
  state = await put(state)
  assert.equal(state.mail[0].error, original.error)
  assert.equal(state.mail[0].retryBlocked, undefined)
  assert.equal(state.mail[0].failureReason, undefined)
})

// Two sections with the same course code, task title and students. Identifying
// rows by student or title alone would submit extra messages.
function reviewedMailFixture() {
  const data = fixture()
  data.mailManual = true
  data.emailEnabled = true
  data.courses.push({ ...data.courses[0], id: 'section-b', section: 'B' })
  data.students[0].courseIds.push('section-b')
  data.students[0].emailOptIn = true
  data.students.push({ ...data.students[0], id: 'peer', email: 'peer@fixture.school' })
  data.tasks.push(
    ...data.tasks.map((task) => ({ ...task, id: task.id + '-b', courseId: 'section-b' })),
  )
  data.grades = data.students.flatMap((s) =>
    ['past', 'past-b'].map((taskId) => ({ studentId: s.id, taskId, points: 2 })),
  )
  return data
}

const selectedMail = (studentId, taskId, status = 'preview') => ({ studentId, taskId, status })
const sendReviewed = (call, state, selection, status = 200) =>
  call('POST', { version: state.version, selection }, 'a', status, '/api/send')

test('manual delivery submits exactly the reviewed pairs and leaves other previews alone', async (t) => {
  const { call, put, provider } = harness(t, true)
  let state = await put({ ...(await call()), data: reviewedMailFixture() })
  state.data.preferences['learner:target'] = '10'
  state = await put(state)
  assert.deepEqual(await call(), state)
  assert.equal(state.mail.length, 4)
  assert.equal(provider.length, 0)
  const selection = [selectedMail('peer', 'new'), selectedMail('learner', 'new-b')]
  const result = await sendReviewed(call, state, selection)
  assert.equal(provider.length, 2)
  for (const row of state.mail) {
    const expected = selection.some((s) => s.studentId === row.studentId && s.taskId === row.taskId)
    assert.equal(result.mail.find((m) => m.id === row.id).status, expected ? 'sent' : 'preview')
    const attempted = provider.find((p) => p.headers['Idempotency-Key'] === 'achieva/' + row.id)
    assert.equal(!!attempted, expected)
    if (expected) {
      const payload = JSON.parse(attempted.body)
      assert.deepEqual(payload.to, [row.to])
      assert.equal(payload.text, row.body)
      assert.equal(payload.subject, row.subject)
    }
  }
  await sendReviewed(call, state, selection, 409)
  await sendReviewed(call, result, selection, 422)
  const one = await sendReviewed(call, result, [selectedMail('learner', 'new')])
  assert.equal(one.mail.filter((m) => m.status === 'sent').length, 3)
  await put(one)
  assert.equal(provider.length, 3)
})

test('invalid or stale selections reject the whole batch without changing the outbox', async (t) => {
  const { call, put, provider } = harness(t, true)
  let now = Date.parse('2030-01-01T10:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const data = reviewedMailFixture()
  data.students[1].emailOptIn = false
  data.tasks.find((task) => task.id === 'new-b').due = new Date(now + 1000).toISOString()
  const state = await put({ ...(await call()), data })
  const valid = selectedMail('learner', 'new')
  const expiring = selectedMail('learner', 'new-b')
  assert.equal(state.mail.length, 4)
  now += 1000
  for (const group of [
    [],
    [valid, valid],
    [valid, null],
    [valid, selectedMail('learner', 'unknown')],
    [valid, selectedMail('peer', 'new')],
    [valid, selectedMail('learner', 'past')],
    [valid, expiring],
    [{ ...valid, status: 'waiting' }],
    [{ ...valid, status: 'failed' }],
  ]) {
    await sendReviewed(call, state, group, 422)
  }
  assert.equal((await call()).version, state.version)
  assert.equal(provider.length, 0)
  await sendReviewed(call, state, [valid])
  assert.equal(provider.length, 1)
})

test('course restrictions protect manual sends, automatic delivery and later retries', async (t) => {
  const { call, put, fail, succeed, provider } = harness(t, true)
  const data = reviewedMailFixture()
  data.mailCourses = ['c']
  let state = await put({ ...(await call()), data })
  const first = selectedMail('learner', 'new')
  const other = selectedMail('learner', 'new-b')
  await sendReviewed(call, state, [first, other], 422)
  assert.equal(provider.length, 0)
  fail()
  state = await sendReviewed(call, state, [first])
  const failure = state.mail.find((m) => m.status === 'failed')
  assert.ok(failure)
  succeed()
  state.data.mailCourses = ['section-b']
  state.data.mailManual = false
  state = await put(state)
  assert.equal(provider.length, 3)
  assert.ok(provider.slice(1).every((p) => JSON.parse(p.body).text.includes('Section B')))
  assert.equal(
    state.mail.find((m) => m.studentId === 'peer' && m.taskId === 'new').status,
    'preview',
  )
  const retry = (status) =>
    call('POST', { id: failure.id, version: state.version }, 'a', status, '/api/retry')
  await retry(422)
  assert.equal(provider.length, 3)
  state.data.mailCourses = ['c']
  state.data.mailManual = true
  state = await put(state)
  await retry(200)
  assert.equal(provider.length, 4)
  assert.equal(provider[0].headers['Idempotency-Key'], provider[3].headers['Idempotency-Key'])
  assert.equal(provider[0].body, provider[3].body)
})

test('reviewed sends require enabled delivery and a configured provider at submission', async (t) => {
  const { call, put, provider, env } = harness(t, true)
  const data = reviewedMailFixture()
  data.emailEnabled = false
  let state = await put({ ...(await call()), data })
  const group = [selectedMail('learner', 'new')]
  await sendReviewed(call, state, group, 422)
  state.data.emailEnabled = true
  for (const mailCourses of [[], ['unknown'], ['c', 'c']]) {
    await put({ ...state, data: { ...state.data, mailCourses } }, 422)
  }
  state = await put(state)
  delete env.RESEND_API_KEY
  await sendReviewed(call, state, group, 422)
  assert.equal(provider.length, 0)
})

test('manual cap is eight distinct pairs, automatic overflow supports group review', async (t) => {
  const { call, put, provider } = harness(t, true)
  const data = reviewedMailFixture()
  for (let i = 0; i < 4; i++) {
    data.tasks.push({ ...data.tasks[1], id: 'exam-' + i })
  }
  let state = await put({ ...(await call()), data })
  const group = state.mail.map((m) => selectedMail(m.studentId, m.taskId, m.status))
  assert.equal(group.length, 12)
  await sendReviewed(call, state, group.slice(0, 9), 422)
  assert.equal(provider.length, 0)
  state = await sendReviewed(call, state, group.slice(0, 8))
  assert.equal(provider.length, 8)
  assert.equal(state.mail.filter((m) => m.status === 'preview').length, 4)
  state.data.mailManual = false
  for (let i = 4; i < 8; i++) {
    state.data.tasks.push({ ...data.tasks[1], id: 'exam-' + i })
  }
  state = await put(state)
  assert.equal(provider.length, 16)
  const waiting = state.mail.filter((m) => m.status === 'waiting')
  assert.equal(waiting.length, 4)
  state = await sendReviewed(
    call,
    state,
    waiting.slice(0, 2).map((m) => selectedMail(m.studentId, m.taskId, m.status)),
  )
  assert.equal(provider.length, 18)
  assert.equal(state.mail.filter((m) => m.status === 'waiting').length, 2)
})

test('simultaneous reviewed requests claim only the winning batch', async (t) => {
  const { call, put, env, provider } = harness(t, true)
  const state = await put({ ...(await call()), data: reviewedMailFixture() })
  const selection = [selectedMail('learner', 'new'), selectedMail('peer', 'new-b')]
  const request = () =>
    handleApi(
      new Request('https://test.invalid/api/send', {
        method: 'POST',
        headers: profileHeader('a'),
        body: JSON.stringify({ version: state.version, selection }),
      }),
      env,
      'a',
      'Owner',
    )
  const responses = await Promise.all([request(), request()])
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
  assert.equal(provider.length, 2)
  assert.equal((await call()).mail.filter((m) => m.status === 'sent').length, 2)
})

test('only an instructor can submit a reviewed batch and only the server chooses content', async (t) => {
  const { call, put, provider, db } = harness(t, true)
  const state = await put({ ...(await call()), data: reviewedMailFixture() })
  const choice = selectedMail('peer', 'new')
  for (const extra of [{ to: 'other@fixture.school' }, { body: 'unreviewed' }]) {
    await sendReviewed(call, state, [{ ...choice, ...extra }], 422)
    await call(
      'POST',
      { version: state.version, selection: [choice], ...extra },
      'a',
      422,
      '/api/send',
    )
  }
  db.prepare(
    "UPDATE profile_sessions SET role='student', student_id='st-01' WHERE owner_id='a'",
  ).run()
  await sendReviewed(call, state, [choice], 403)
  assert.equal(provider.length, 0)
})

test('changing only the case of a recipient preserves the failed or waiting claim and retry body', async (t) => {
  const { provider } = harness(t, true)
  const data = fixture()
  data.students[0].emailOptIn = true
  data.emailEnabled = true
  const [preview] = reconcile(data, [], false)
  const sender = { RESEND_API_KEY: 'fixture', ALERT_FROM: 'qa@fixture.school' }
  // Model a real earlier claim with immutable payload metadata.
  await reservePayload(preview, sender)
  data.students[0].email = 'Person@fixture.school'
  for (const status of ['failed', 'waiting']) {
    const [entry] = reconcile(data, [{ ...preview, status }], true)
    assert.equal(entry.status, status)
    assert.equal(entry.id, preview.id)
    const [claim] = reconcile(data, [entry], true, entry.id)
    assert.equal(claim.status, 'queued')
    assert.equal(claim.id, preview.id)
    if (status === 'failed') assert.equal(claim.to, preview.to)
    await reservePayload(claim, sender)
    await deliver(claim, sender)
  }
  assert.equal(provider.length, 2)
})

test('a retry reservation crossing 23 hours stops before the provider', async (t) => {
  const { provider, env } = harness(t, true)
  const data = fixture()
  data.students[0].emailOptIn = true
  data.emailEnabled = true
  const first = Date.parse('2030-01-01T00:00Z')
  const expiry = first + 23 * 3600000
  const [preview] = reconcile(data, [], false, undefined, first)
  const [claim] = reconcile(data, [{ ...preview, status: 'failed' }], true, preview.id, expiry - 1)
  assert.equal(claim.status, 'queued')
  t.mock.method(Date, 'now', () => expiry)
  await deliver(claim, env)
  assert.equal(claim.status, 'failed')
  assert.match(claim.error, /retry window/)
  assert.equal(provider.length, 0)
})

test('address round trip preserves the failed key and retry deadline and never auto-submits', async (t) => {
  const { call, put, provider, fail, succeed, retry } = harness(t, true)
  let now = Date.parse('2030-03-01T10:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const data = fixture()
  data.emailEnabled = data.students[0].emailOptIn = true
  fail()
  let state = await put({ ...(await call()), data })
  const failed = state.mail[0]
  assert.equal(failed.status, 'failed')
  succeed()
  now += 24 * 3600000
  for (const email of ['changed@fixture.school', 'next@fixture.school', failed.to]) {
    Object.assign(state.data.students[0], { email, emailOptIn: false })
    state = await put(state)
    state.data.students[0].emailOptIn = true
    state = await put(state)
    assert.equal(state.mail.length, 1)
    assert.equal(state.mail[0].status, email === failed.to ? 'failed' : 'waiting')
    assert.equal(provider.length, 1)
  }
  assert.equal(state.mail[0].id, failed.id)
  assert.equal(state.mail[0].createdAt, failed.createdAt)
  await retry(state, 422)
  assert.equal(provider.length, 1)
})

test('an address correction keeps waiting reminders under explicit review', () => {
  const data = fixture()
  data.emailEnabled = data.students[0].emailOptIn = true
  let mail = reconcile(data, [], false)
  mail[0].status = 'waiting'
  for (const email of ['changed@fixture.school', 'person@fixture.school']) {
    data.students[0].email = email
    mail = reconcile(data, mail, true)
    assert.equal(mail[0].status, 'waiting')
  }
  assert.equal(reconcile(data, mail, true, mail[0].id)[0].status, 'queued')
})

test('instructor preview saves records without sending pending reminders', async (t) => {
  const { call, put, provider } = harness(t, true)
  const data = fixture()
  data.students.push({ ...data.students[0], id: 'second', email: 'second@fixture.school' })
  data.emailEnabled = data.students[0].emailOptIn = true
  data.mailTemplate = { style: 'plan', note: 'Read chapter 2.' }
  let state = await put({ ...(await call()), data })
  assert.equal(provider.length, 0)
  state = await call('PUT', {
    version: state.version,
    preview: true,
    changes: { fields: { emailEnabled: true, preferences: { 'second:target': '12' } }, grades: [] },
  })
  assert.equal(state.mail[0].status, 'preview')
  assert.equal((await call()).data.preferences['second:target'], '12')
  await call(
    'POST',
    { version: state.version, preview: true, id: state.mail[0].id },
    'a',
    422,
    '/api/retry',
  )
  assert.equal(provider.length, 0)
  state.data.grades[0].points = 1
  state = await put(state)
  assert.equal(provider.length, 1)
  assert.equal(state.mail[0].status, 'sent')
})

test('clock-driven previews retain the first High deadline across reads and personal saves', async (t) => {
  const { call, put, provider } = harness(t, true)
  const hour = 3600000
  const start = Date.parse('2030-03-01T10:00:00Z')
  let now = start - 1
  t.mock.method(Date, 'now', () => now)
  const d = fixture()
  d.tasks[0].due = new Date(start).toISOString()
  d.tasks.push({ ...d.tasks[0], id: 'later', due: new Date(start + 24 * hour).toISOString() })
  d.grades.push({ ...d.grades[0], taskId: 'later' })
  const saved = await put({ ...(await call()), data: d })
  assert.equal(saved.mail.length, 0)
  now += hour
  const first = await call()
  assert.equal(Date.parse(first.mail[0].createdAt), start)
  now += 24 * hour
  const next = await call()
  assert.equal(next.version, saved.version)
  assert.equal(next.mail[0].createdAt, first.mail[0].createdAt)
  assert.equal((await put(next)).mail[0].createdAt, first.mail[0].createdAt)
  assert.equal(provider.length, 0)
})

test('matching tasks have distinct messages and original details survive editing and archive', async (t) => {
  const { call, put, provider } = harness(t, true)
  const data = fixture()
  data.emailEnabled = data.students[0].emailOptIn = true
  data.tasks.push(
    { ...data.tasks[1], id: 'twin' },
    { ...data.tasks[1], id: 'other', maxPoints: 60 },
  )
  let state = await put({ ...(await call()), data })
  assert.equal(provider.length, 3)
  assert.equal(new Set(state.mail.map((m) => m.body)).size, 3)
  for (const m of state.mail)
    assert.ok(m.body.includes(m.taskId === 'other' ? '60 pts' : 'Ref ' + m.taskId))
  const original = structuredClone(state.mail)
  state.data.tasks[1].title = 'Revised'
  state.data.courses[0].code = 'New'
  state = await put(state)
  state.data.courses[0].archived = true
  state = await put(state)
  assert.deepEqual((await call()).mail, original)
})

test('unchanged instructor forms keep the version and eligible reminders until a real edit', async (t) => {
  const { call, put, provider } = harness(t, true)
  const data = fixture()
  data.emailEnabled = data.students[0].emailOptIn = true
  data.mailTemplate = { style: 'support', note: 'Check your materials.' }
  const state = await put({ ...(await call()), data })
  const { version } = state
  const reorder = (value) => Object.fromEntries(Object.entries(value).reverse())
  for (const collection of ['students', 'courses', 'tasks', 'grades']) {
    const copy = structuredClone(state.data)
    copy[collection] = copy[collection].map(reorder)
    const patch = workspaceUpdate(state.data, copy)
    assert.ok(emptyUpdate(state.data, patch))
    const res = await call('PUT', { version, changes: patch })
    assert.equal(res.version, version)
    assert.equal(res.mail[0].status, 'preview')
    assert.equal((await put({ version, data: copy })).version, version)
    if (collection !== 'grades') {
      const fields = { [collection]: copy[collection] }
      const result = await call('PUT', { version, changes: { fields, grades: [] } })
      assert.equal(result.version, version)
    }
  }
  const grades = [['learner', 'past', 2]]
  const same = await call('PUT', { version, changes: { fields: {}, grades } })
  assert.equal(same.version, version)
  assert.deepEqual(await call(), state)
  assert.equal(provider.length, 0)
  const changed = structuredClone(state.data)
  changed.grades[0].points = 1
  const changes = workspaceUpdate(state.data, changed)
  assert.equal(emptyUpdate(state.data, changes), false)
  const committed = await call('PUT', { version, changes })
  assert.equal(committed.version, version + 2)
  assert.equal(committed.mail[0].status, 'sent')
  await call('PUT', { version, changes }, 'a', 409)
  assert.equal(provider.length, 1)
})

test('retry checks the complete reserved envelope across sender changes and missing fingerprints', async (t) => {
  const { call, put, fail, succeed, retry, storedMail, env, db, provider } = harness(t, true)
  const data = fixture()
  data.emailEnabled = data.students[0].emailOptIn = true
  const initial = env.ALERT_FROM
  fail()
  const state = await put({ ...(await call()), data })
  const [attempt] = storedMail()
  assert.equal(attempt.payloadDigest, createHash('sha256').update(provider[0].body).digest('hex'))
  assert.equal(state.mail[0].status, 'failed')
  assert.ok(!JSON.stringify(state).includes(attempt.payloadDigest))
  succeed()
  for (const sender of ['New <no-reply@example.com>', 'Achieva <No-reply@example.com>', 'different@example.org']) {
    env.ALERT_FROM = sender
    const blocked = await call()
    assert.equal(blocked.mail[0].retryBlocked, true)
    assert.match(blocked.mail[0].error, /sender/)
    assert.match((await retry(blocked, 422)).error, /sender/)
    assert.equal(provider.length, 1)
  }
  env.ALERT_FROM = initial
  for (const digest of [undefined, 'invalid']) {
    db.prepare('UPDATE workspaces SET mail=? WHERE owner_id=?')
      .run(JSON.stringify([{ ...attempt, payloadDigest: digest }]), 'a')
    assert.equal((await call()).mail[0].retryBlocked, true)
    await retry(state, 422)
    assert.equal(provider.length, 1)
  }
  db.prepare('UPDATE workspaces SET mail=? WHERE owner_id=?').run(JSON.stringify([attempt]), 'a')
  const recovered = await retry(state)
  assert.equal(recovered.mail[0].status, 'sent')
  assert.equal(provider.length, 2)
  assert.equal(provider[1].body, provider[0].body)
  assert.equal(provider[1].headers['Idempotency-Key'], provider[0].headers['Idempotency-Key'])
  assert.ok(!('payloadDigest' in storedMail()[0]))
})

test('shared Resend hold survives a different tab, blocks delivery and still saves academic changes', async (t) => {
  const { call, put, env, provider, storedMail } = harness(t, true)
  const start = Date.parse('2030-02-01T12:00:00Z')
  let now = start
  t.mock.method(Date, 'now', () => now)
  env.ACHIEVA_TEST_TO = 'owner@fixture.school'
  const state = await put({ ...(await call()), data: reviewedMailFixture() })
  const limit = (delay) => Response.json({ error: 'sensitive provider detail' }, {
    status: 429, headers: { 'Retry-After': delay },
  })
  globalThis.fetch.mock.mockImplementationOnce(async () => limit('12'))
  const result = await sendReviewed(call, state, [selectedMail('learner', 'new')])
  const failed = result.mail.find((m) => m.status === 'failed')
  assert.equal(failed.retryAfter, start + 12_000)
  assert.match(failed.error, /429/)
  assert.doesNotMatch(failed.error, /settings|sensitive/)
  const original = globalThis.fetch.mock.calls.at(-1).arguments[1]
  const retry = (s, status) => call('POST', { id: failed.id, version: s.version }, 'a', status, '/api/retry')
  await retry(result, 429)
  await sendReviewed(call, result, [selectedMail('peer', 'new')], 429)
  const receipt = await handleApi(new Request('https://test.invalid/api/test-delivery', {
    method: 'POST', headers: profileHeader('b'), body: '{}',
  }), env, 'b', 'Other')
  assert.equal(receipt.status, 429)
  assert.equal(receipt.headers.get('Retry-After'), '12')
  assert.doesNotMatch(await receipt.text(), /sensitive/)
  assert.equal((await recordMailLimit(env.DB, limit('2'))).retryAfter, start + 12_000)
  result.data.mailManual = false
  result.data.courses[0].room = '301'
  const held = await put(result)
  assert.equal(held.version, result.version + 1)
  assert.equal((await call()).data.courses[0].room, '301')
  const waiting = storedMail().filter((m) => m.status === 'waiting')
  assert.equal(waiting.length, 3)
  assert.ok(waiting.every((m) => !m.reservedAt && !m.firstAttemptAt && !m.payloadDigest))
  now += 11_999
  await retry(held, 429)
  assert.equal(globalThis.fetch.mock.callCount(), 1)
  now++
  const success = await retry(held, 200)
  assert.equal(provider.length, 1)
  assert.equal(provider[0].body, original.body)
  assert.equal(provider[0].headers['Idempotency-Key'], original.headers['Idempotency-Key'])
  const accepted = success.mail.find((m) => m.id === failed.id)
  assert.equal(accepted.status, 'sent')
  assert.equal(accepted.retryAfter, undefined)
  assert.equal(success.mail.filter((m) => m.status === 'waiting').length, 3)
})

test('Retry-After uses a valid date or seconds and never echoes arbitrary headers', (t) => {
  const now = Date.parse('2030-02-01T12:00:00Z')
  t.mock.method(Date, 'now', () => now)
  for (const [value, seconds] of [
    ['5', 5], [new Date(now + 33_000).toUTCString(), 33],
    [new Date(now - 1).toUTCString(), 1], ['-1', 1], ['invalid-provider-value', 1],
    ['9'.repeat(90), 1], [null, 1],
  ]) {
    const problem = rateLimitProblem(new Response(null, {
      status: 429, headers: value === null ? {} : { 'Retry-After': value },
    }))
    assert.equal(problem.retryAfter, now + seconds * 1000)
    assert.equal(problem.status, 429)
    assert.doesNotMatch(problem.message, /invalid-provider-value|check your sending settings/i)
  }
})
