import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { localDatabase, migrateLocal } from './local-db.mjs'
import { dropEnrollment } from '../src/academic/enrollment.ts'
import { alertsFor } from '../src/academic/plan-actions.ts'
import { calculateRisks } from '../src/academic/risk.ts'
import { workspaceUpdate } from '../src/academic/workspace-update.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { handleApi } = await import('./api.ts')
const { openProfile } = await import('./profiles.ts')
const { validate } = await import('./validation.ts')
hooks.deregister()

const me = 'st-01'
const peer = 'st-01:quiz'
const now = Date.parse('2030-01-01T12:00:00Z')

async function workspace(t, high = false, legacy = {}) {
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = { DB: localDatabase(db) }
  const owner = await openProfile(env.DB, 'demo', 'instructor', '')
  const learner = await openProfile(env.DB, 'demo', 'student', me)
  async function request(role, body, status = 200) {
    const token = role === 'student' ? learner.token : owner.token
    const req = new Request('https://test.invalid/api/state', {
      method: body ? 'PUT' : 'GET',
      headers: { 'X-Achieva-Profile': token },
      body: body && JSON.stringify(body),
    })
    const response = await handleApi(req, env, 'demo', 'Demo')
    const value = await response.json()
    assert.equal(response.status, status, value.error)
    return value
  }

  // Both pairings formerly produced the same "st-01:quiz:fall" suffix.
  const { data } = await request('preview')
  data.students = data.students.slice(0, 2).map((s, i) => ({
    ...s,
    id: i ? peer : me,
    courseIds: ['cs-301'],
  }))
  data.tasks = ['past', 'quiz:fall', 'fall'].map((id, i) => ({
    id,
    title: id,
    courseId: 'cs-301',
    maxPoints: 10,
    kind: i ? 'Exam' : 'Quiz',
    due: new Date(now + (i ? 1 : -1) * 3_600_000).toISOString(),
  }))
  data.grades = [me, peer].map((studentId) => ({
    studentId,
    taskId: 'past',
    points: high ? 1 : 10,
  }))
  data.plans = []
  data.reminders = []
  data.completed = {}
  data.preferences = {
    'st-01:target': '12',
    'st-01:quiz:target': '18',
    'st-01:quiz:circle:cs-301': 'yes',
  }
  Object.assign(data, legacy)
  validate(data)
  // Simulate a pre-upgrade persisted workspace without touching a live service.
  db.prepare('UPDATE workspaces SET payload = ? WHERE owner_id = ?').run(
    JSON.stringify(data),
    'demo',
  )
  return request
}

function item(data, studentId, taskId) {
  return alertsFor(data, studentId, calculateRisks(data), now).find((a) => a.task.id === taskId)
}

for (const kind of ['due', 'risk']) {
  test(kind + ' receipts round-trip independently in Student and Instructor preview', async (t) => {
    const request = await workspace(t, kind === 'risk')
    const before = await request('preview')
    const mine = item(before.data, me, 'quiz:fall')
    const theirs = item(before.data, peer, 'fall')
    assert.equal(mine.type, kind)
    assert.equal(theirs.type, kind)
    assert.notEqual(mine.id, theirs.id)
    const mark = (state, id) => ({
      version: state.version,
      preview: state.profile.role === 'instructor',
      changes: workspaceUpdate(state.data, {
        ...state.data,
        dismissed: [...state.data.dismissed, id],
      }),
    })
    await request('preview', mark(before, theirs.id))
    const student = await request('student')
    assert.deepEqual(student.data.dismissed, [])
    assert.equal(student.data.riskReadAt, undefined)
    assert.equal(item(student.data, me, 'quiz:fall').read, false)
    await request('student', mark(student, theirs.id), 403)
    await request('student', mark(student, mine.id))
    const both = await request('preview')
    assert.equal(item(both.data, me, 'quiz:fall').read, true)
    assert.equal(item(both.data, peer, 'fall').read, true)
    if (kind === 'risk')
      assert.deepEqual(both.data.riskReadAt, { [theirs.id]: now, [mine.id]: now })
    both.data.tasks.find((task) => task.id === 'quiz:fall').due = new Date(
      now + 7_200_000,
    ).toISOString()
    await request('preview', { version: both.version, data: both.data })
    assert.deepEqual((await request('student')).data.dismissed, [])
    assert.deepEqual((await request('preview')).data.dismissed, [theirs.id])
  })

  test(
    kind + ' migration resolves only provable pairs before projection or roster edits',
    async (t) => {
      const ambiguous = kind + ':st-01:quiz:fall'
      const unique = kind + ':st-01:quiz:quiz:fall'
      const request = await workspace(t, kind === 'risk', {
        dismissed: [ambiguous, unique],
        ...(kind === 'risk' && { riskReadAt: { [ambiguous]: now - 10, [unique]: now - 20 } }),
      })
      const student = await request('student')
      assert.deepEqual(student.data.dismissed, [])
      const before = await request('preview')
      const preserved = item(before.data, peer, 'quiz:fall').id
      assert.deepEqual(before.data.dismissed, [preserved])
      if (kind === 'risk') assert.deepEqual(before.data.riskReadAt, { [preserved]: now - 20 })
      for (const role of ['student', 'preview']) {
        for (const changes of [
          { fields: { dismissed: [ambiguous] }, grades: [] },
          { fields: {}, grades: [], alerts: [[ambiguous, false]] },
        ]) {
          const failure = await request(role, { version: before.version, changes }, 422)
          assert.match(failure.error, /reload/i)
        }
      }
      dropEnrollment(before.data, me, ['cs-301'], true)
      before.data.students = before.data.students.filter((s) => s.id === peer)
      await request('preview', { version: before.version, data: before.data })
      const { data } = await request('preview')
      assert.deepEqual(data.dismissed, [preserved])
      assert.equal(item(data, peer, 'fall').read, false)
      assert.deepEqual(data.preferences, {
        'st-01:quiz:target': '18',
        'st-01:quiz:circle:cs-301': 'yes',
      })
    },
  )
}
