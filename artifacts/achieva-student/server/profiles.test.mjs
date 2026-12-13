import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, pbkdf2Sync } from 'node:crypto'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { localDatabase, migrateLocal } from './local-db.mjs'
import { workspaceUpdate } from '../src/academic/workspace-update.ts'
import { dropEnrollment } from '../src/academic/enrollment.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { handleApi } = await import('./api.ts')
hooks.deregister()

// Only test credentials are used. Reproduce the verification format independently.
const teacher = { userId: 'instructor', password: 'test-teacher' }
const learner = { userId: 'student', password: 'test-learner' }
const sid = 'st-01'
function verifier(account, salt) {
  return salt + ':' + pbkdf2Sync(account.password, salt, 100000, 32, 'sha256').toString('hex')
}
const hashes = {
  ACHIEVA_INSTRUCTOR_HASH: verifier(teacher, '01'.repeat(16)),
  ACHIEVA_STUDENT_HASH: verifier(learner, '02'.repeat(16)),
}

function setup(t) {
  const db = new DatabaseSync(':memory:')
  migrateLocal(db)
  const env = {
    DB: localDatabase(db),
    ...hashes,
    RESEND_API_KEY: 'fixture',
    ALERT_FROM: 'Achieva <no-reply@example.com>',
  }
  const provider = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  t.after(() => {
    db.close()
    assert.equal(provider.mock.callCount(), 0)
  })
  async function api(path, status, { token, body, owner = 'site-a', method } = {}) {
    const request = new Request('https://test.invalid/api/' + path, {
      method: method ?? (path === 'state' ? (body ? 'PUT' : 'GET') : 'POST'),
      headers: {
        'Content-Type': 'application/json',
        'X-Achieva-Client': '1',
        ...(token ? { 'X-Achieva-Profile': token } : {}),
      },
      body: JSON.stringify(body),
    })
    const response = await handleApi(request, env, owner, 'Fixture owner')
    const result = await response.json()
    assert.equal(response.status, status, result.error)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    if (status >= 400) assert.deepEqual(Object.keys(result), ['error'])
    return result
  }
  const login = (body, status = 200) => api('login', status, { body })
  const read = (token, status = 200) => api('state', status, { token })
  const save = (token, before, edit, status = 200) => {
    const after = structuredClone(before.data)
    edit(after)
    const body = { version: before.version, changes: workspaceUpdate(before.data, after) }
    return api('state', status, { token, body })
  }
  return { db, env, api, login, read, save }
}

test('only the two matching sample credential pairs issue a profile for a signed-in owner', async (t) => {
  const { db, env, api, login, read } = setup(t)
  await api('login', 401, { owner: '', body: teacher })
  await api('login', 405, { method: 'GET' })
  await read(undefined, 401)
  for (const body of [
    {},
    { userId: learner.userId },
    { password: teacher.password },
    { userId: 'unknown', password: teacher.password },
    { userId: teacher.userId, password: learner.password },
    { userId: learner.userId, password: teacher.password },
    { ...teacher, password: teacher.password.toUpperCase() },
  ])
    await login(body, 401)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_sessions').get().n, 0)
  const grant = await login({ ...teacher, userId: '  Instructor  ' })
  assert.equal(grant.profile.role, 'instructor')
  assert.equal(grant.profile.studentId, '')
  assert.match(grant.token, /^[a-f0-9]{64}$/)
  assert.equal(
    db.prepare('SELECT token_hash FROM profile_sessions').get().token_hash,
    createHash('sha256').update(grant.token).digest('hex'),
  )
  const student = await login({ ...learner, role: 'instructor', studentId: 'st-02' })
  assert.equal(student.profile.role, 'student')
  assert.equal(student.profile.studentId, sid)
  assert.notEqual(grant.token, student.token)
  delete env.ACHIEVA_STUDENT_HASH
  await login(learner, 503)
})

test('profile grants are scoped to the owner, revoked individually and rejected at expiry', async (t) => {
  const { api, login, read } = setup(t)
  const a = await login(teacher)
  const b = await login(learner)
  await api('state', 401, { owner: 'site-b', token: a.token })
  await api('logout', 200, { owner: 'site-b', token: a.token })
  assert.deepEqual((await read(a.token)).profile, a.profile)
  await api('logout', 200, { token: a.token })
  await read(a.token, 401)
  await api('state', 401, { token: a.token, body: { version: 1 } })
  await api('retry', 401, { token: a.token, body: { version: 1 } })
  let now = b.profile.expiresAt - 1
  t.mock.method(Date, 'now', () => now)
  assert.deepEqual((await read(b.token)).profile, b.profile)
  now++
  await read(b.token, 401)
})

function assertPersonal(state, full) {
  assert.equal(state.profile.role, 'student')
  assert.equal(state.profile.studentId, sid)
  assert.equal(state.ownerName, '')
  assert.equal(state.emailConfigured, false)
  assert.equal(state.data.emailEnabled, false)
  assert.deepEqual(state.mail, [])
  assert(!('storage' in state))
  assert.deepEqual(
    state.data.students.map((s) => s.id),
    [sid],
  )
  assert(!JSON.stringify(state).includes(full.data.students[1].email))
  for (const collection of ['grades', 'plans', 'reminders']) {
    assert(state.data[collection].every((item) => item.studentId === sid))
  }
}

test('instructor grades reach Student and personal study edits return without disclosing other records', async (t) => {
  const { login, read, save } = setup(t)
  const instructor = (await login(teacher)).token
  const student = (await login(learner)).token
  const before = await read(instructor)
  assert(before.storage.usedBytes > 0)
  assert(before.emailConfigured && before.mail.length)
  const taskId = 'cs-301-next0'
  const graded = await save(instructor, before, (data) => {
    data.emailEnabled = true
    data.grades.push({ studentId: sid, taskId, points: 81 })
  })
  const personal = await read(student)
  assertPersonal(personal, graded)
  assert.equal(personal.data.grades.find((g) => g.taskId === taskId).points, 81)
  const updated = await save(student, personal, (data) => {
    data.plans[0].title = 'Exam practice'
    data.reminders[0].read = true
    data.preferences[sid + ':target'] = '18'
  })
  assertPersonal(updated, graded)
  assert.deepEqual(await read(student), updated)
  await save(
    instructor,
    graded,
    (data) => {
      data.emailEnabled = false
    },
    409,
  )
  const latest = await read(instructor)
  assert.equal(latest.data.plans[0].title, 'Exam practice')
  assert.equal(latest.data.reminders[0].read, true)
  assert.equal(latest.data.preferences[sid + ':target'], '18')
  assert.equal(latest.data.emailEnabled, true)
  assert.deepEqual(latest.data.grades, graded.data.grades)
  assert.deepEqual(latest.data.students, graded.data.students)
})

test('student sessions cannot replace the workspace, alter academic records or operate email delivery', async (t) => {
  const { login, api, read, save } = setup(t)
  const instructor = (await login(teacher)).token
  const token = (await login(learner)).token
  const full = await read(instructor)
  const personal = await read(token)
  await api('send', 403, { token, body: { version: full.version, selection: [] } })
  await api('retry', 403, { token, body: { version: full.version, id: full.mail[0].id } })
  await api('state', 403, { token, body: { version: full.version, data: full.data } })
  for (const edit of [
    (data) => data.grades[0].points++,
    (data) => {
      data.emailEnabled = true
    },
    (data) => data.students.pop(),
    (data) => {
      data.plans[0].studentId = 'st-02'
    },
    (data) => data.tasks.pop(),
  ])
    await save(token, personal, edit, 403)
  assert.deepEqual((await read(instructor)).data, full.data)
  assert.equal((await read(token)).version, full.version)
})

test('removing the linked learner prevents both an existing session and a new login using a different student', async (t) => {
  const { login, read, save } = setup(t)
  const instructor = (await login(teacher)).token
  const token = (await login(learner)).token
  const roster = await read(instructor)
  const updated = await save(instructor, roster, (data) => {
    dropEnrollment(data, sid, data.students.find((s) => s.id === sid).courseIds, true)
    data.students = data.students.filter((s) => s.id !== sid)
  })
  assert(updated.data.students.length > 0)
  await read(token, 403)
  await login(learner, 403)
  assert.deepEqual((await read(instructor)).data, updated.data)
})
