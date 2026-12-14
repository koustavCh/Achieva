import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { localDatabase, migrateLocal } from './local-db.mjs'
import { workspaceUpdate } from '../src/academic/workspace-update.ts'
import { alertsFor } from '../src/academic/plan-actions.ts'
import { calculateRisks } from '../src/academic/risk.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { handleApi } = await import('./api.ts')
const { openProfile } = await import('./profiles.ts')
hooks.deregister()

const student = 'st-01'
const peer = 'st-02'
const risk = 'risk:st-01:exam'
const first = Date.parse('2030-01-01T12:00:00Z')
const day = 86_400_000

// Earlier scores enter the calculation at +1 and +2 minutes without a version change.
async function setup(t, read = false) {
  let now = first
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = { DB: localDatabase(db) }
  const owner = await openProfile(env.DB, 'fixture', 'instructor', '')
  const pupil = await openProfile(env.DB, 'fixture', 'student', student)
  async function request(role, body, status = 200) {
    const token = role === 'student' ? pupil.token : owner.token
    const req = new Request('https://test.invalid/api/state', {
      method: body ? 'PUT' : 'GET',
      headers: { 'X-Achieva-Profile': token },
      body: JSON.stringify(body),
    })
    const result = await handleApi(req, env, 'fixture', 'Test')
    const value = await result.json()
    assert.equal(result.status, status, value.error)
    return value
  }
  const { data, version } = await request('preview')
  data.students = data.students
    .slice(0, 2)
    .map((s) => ({ ...s, courseIds: ['cs-301', 'math-240'] }))
  const task = (id, offset, courseId = 'cs-301') => ({
    id,
    courseId,
    title: id,
    due: new Date(first + offset).toISOString(),
    kind: id === 'exam' ? 'Exam' : 'Quiz',
    maxPoints: 10,
  })
  data.tasks = [
    task('past', -day),
    task('dip', 60_000),
    task('return', 120_000),
    task('exam', 7 * day),
    task('a', day, 'math-240'),
    task('b', day, 'math-240'),
  ]
  data.grades = [student, peer].flatMap((studentId) =>
    [5, 10, 2].map((points, i) => ({ studentId, taskId: data.tasks[i].id, points })),
  )
  data.plans = []
  data.reminders = []
  data.dismissed = read ? [risk] : []
  await request('preview', { version, data })
  return {
    request,
    tick(offset) {
      now = first + offset
    },
  }
}

function mark(state, keys) {
  const data = { ...state.data, dismissed: [...state.data.dismissed, ...keys] }
  return {
    version: state.version,
    preview: state.profile.role === 'instructor',
    changes: workspaceUpdate(state.data, data, Date.now()),
  }
}

async function assertReturned(request, due) {
  for (const role of ['student', 'preview']) {
    const { data, mail } = await request(role)
    const items = alertsFor(data, student, calculateRisks(data), Date.now())
    assert.equal(items.find((item) => item.id === risk)?.read, false)
    assert.equal(data.riskReadAt?.[risk], undefined)
    assert.deepEqual(
      data.dismissed,
      role === 'student' ? due.filter((id) => id.startsWith('due:st-01:')) : due,
    )
    if (role === 'student') assert.deepEqual(mail, [])
    else
      assert(
        mail.some((m) => m.studentId === student && m.taskId === 'exam' && m.status === 'preview'),
      )
  }
}

for (const [role, target] of [
  ['student', student],
  ['preview', student],
  ['preview', peer],
]) {
  for (const n of [1, 2]) {
    test(`${role} reading ${n} Math alert${n === 1 ? '' : 's'} for ${target} preserves a new CS warning`, async (t) => {
      const { request, tick } = await setup(t, true)
      const due = ['a', 'b'].slice(0, n).map((task) => 'due:' + target + ':' + task)
      tick(59_950)
      const before = await request(role)
      const body = mark(before, due)
      assert.deepEqual(
        body.changes.alerts,
        due.map((id) => [id, true]),
      )
      assert(!('dismissed' in body.changes.fields))
      tick(60_050)
      const low = await request(role, body)
      assert(!low.data.dismissed.includes(risk))
      assert.deepEqual(low.data.grades, before.data.grades)
      tick(120_001)
      await assertReturned(request, due)
    })
  }
}

for (const role of ['student', 'preview']) {
  test(`${role} bulk reads belong to the displayed High period only`, async (t) => {
    const { request, tick } = await setup(t)
    const due = 'due:st-01:a'
    const stale = mark(await request(role), [risk, due])
    assert.deepEqual(stale.changes.alerts[0], [risk, true, first - day])
    tick(120_001)
    const fresh = await request(role, stale)
    await assertReturned(request, [due])
    const retry = mark(fresh, [risk])
    assert.deepEqual(retry.changes.alerts[0], [risk, true, first + 120_000])
    tick(125_000)
    const saved = await request(role, retry)
    assert.equal(saved.data.riskReadAt[risk], Date.now())
    assert.deepEqual((await request('student')).data.dismissed, [due, risk])
  })

  test(`${role} legacy list cannot reinstate an expired receipt`, async (t) => {
    const { request, tick } = await setup(t, true)
    const { version, data } = await request(role)
    const due = 'due:st-01:a'
    tick(role === 'student' ? 60_001 : 120_001)
    const changes = { fields: { dismissed: [...data.dismissed, due] }, grades: [] }
    await request(role, { version, changes, preview: role === 'preview' })
    tick(120_001)
    await assertReturned(request, [due])
    const fresh = await request(role)
    const explicit = { fields: { dismissed: [...fresh.data.dismissed, risk] }, grades: [] }
    const reread = await request(role, {
      version: fresh.version,
      changes: explicit,
      preview: role === 'preview',
    })
    assert.equal(reread.data.riskReadAt[risk], Date.now())
  })
}

test('invalid or cross-learner alert changes are rejected as a unit', async (t) => {
  const { request } = await setup(t)
  const before = await request('preview')
  const body = mark(await request('student'), ['due:st-01:a'])
  for (const [entry, status] of [
    [['risk:st-02:exam', true, first - day], 403],
    [['due:st-02:a', false], 403],
    [['due:st-01:a', false], 422],
    [[risk, true, 'invalid'], 422],
    [[risk, false, first], 422],
    [['due:st-01:b', true, first], 422],
  ]) {
    const changes = { ...body.changes, alerts: [...body.changes.alerts, entry] }
    await request('student', { ...body, changes }, status)
  }
  assert.deepEqual(await request('preview'), before)
})
