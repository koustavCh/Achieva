import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { localDatabase, migrateLocal } from '../../server/local-db.mjs'
import { canKeepDraft } from './draft-recovery.ts'
import { savePlan } from './plan-actions.ts'
import { saveWeeklyGoal } from './workload.ts'
import { workspaceUpdate } from './workspace-update.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { seedData } = await import('./seed.ts')
const { handleApi } = await import('../../server/api.ts')
const { openProfile } = await import('../../server/profiles.ts')
const { studentData } = await import('../../server/student-access.ts')
hooks.deregister()

const sid = 'st-01'
const other = 'st-02'
const taskId = 'cs-301-next0'
const circle = sid + ':circle:cs-301'
const record = { kind: 'record' }
const study = { kind: 'study', studentId: sid, taskId }
const goal = { kind: 'goal', key: sid + ':target' }
const grade = { studentId: other, taskId, points: 18 }

function state(role = 'instructor') {
  const studentId = role === 'student' ? sid : ''
  const profile = { role, studentId, expiresAt: Date.now() + 60_000 }
  const data = studentId ? studentData(seedData(), studentId) : seedData()
  return { profile, data, version: 2, mail: [], emailConfigured: false, ownerName: '' }
}

function newer(before, edit = () => {}) {
  const fresh = structuredClone(before)
  fresh.version++
  edit(fresh.data)
  return fresh
}

test('stale instructor grade needs a retry and preserves both student membership and plan edits', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = { DB: localDatabase(db) }
  const teacher = await openProfile(env.DB, 'owner', 'instructor', '')
  const student = await openProfile(env.DB, 'owner', 'student', sid)

  async function request(session, before, edit, status = 200) {
    let body
    if (edit) {
      const after = structuredClone(before.data)
      edit(after)
      body = JSON.stringify({
        version: before.version,
        changes: workspaceUpdate(before.data, after),
      })
    }
    const req = new Request('https://test.invalid/api/state', {
      method: body ? 'PUT' : 'GET',
      headers: {
        'X-Achieva-Client': '1',
        'X-Achieva-Profile': session.token,
        'Content-Type': 'application/json',
      },
      body,
    })
    const response = await handleApi(req, env, 'owner', 'Fixture owner')
    const result = await response.json()
    assert.equal(response.status, status, result.error)
    return result
  }

  const enterGrade = (d) => d.grades.push(grade)
  const before = await request(teacher)
  const initial = await request(student)
  const joined = await request(student, initial, (d) => (d.preferences[circle] = 'yes'))
  await request(teacher, before, enterGrade, 409)
  const afterJoin = await request(teacher)
  assert.equal(canKeepDraft(record, before, afterJoin), true)
  await request(student, joined, (d) => (d.plans[0].minutes = 70))
  await request(teacher, afterJoin, enterGrade, 409)
  const afterPlan = await request(teacher)
  assert.equal(canKeepDraft(record, afterJoin, afterPlan), true)
  const matches = (g) => g.studentId === other && g.taskId === taskId
  assert.equal(afterPlan.data.grades.some(matches), false)
  const saved = await request(teacher, afterPlan, enterGrade)
  assert.equal(saved.data.grades.find(matches).points, grade.points)
  const learner = await request(student)
  assert.equal(learner.data.preferences[circle], 'yes')
  assert.equal(learner.data.plans[0].minutes, 70)
  assert.equal(learner.data.grades.some(matches), false)
})

test('grade drafts protect every grade pair, while a goal protects its own preference', async () => {
  const before = state()
  const fresh = newer(before, (d) => d.grades.push(grade))
  assert.equal(canKeepDraft(record, before, fresh), false)
  const removed = newer(before, (d) => d.grades.pop())
  assert.equal(canKeepDraft(record, before, removed), false)
  let submitted
  await saveWeeklyGoal(
    async (edit, _message, draft) => {
      submitted = draft
      assert.equal(canKeepDraft(draft, before, fresh), true)
      const updated = newer(fresh, (d) => (d.preferences[other + ':target'] = '10'))
      assert.equal(canKeepDraft(draft, fresh, updated), true)
      const competing = newer(updated, (d) => (d.preferences[goal.key] = '6'))
      assert.equal(canKeepDraft(draft, updated, competing), false)
      edit(updated.data)
      assert.equal(updated.data.preferences[goal.key], '8')
      assert.equal(updated.data.preferences[other + ':target'], '10')
      return true
    },
    goal.key,
    12,
    '8',
  )
  assert.deepEqual(submitted, goal)
})

test('study drafts protect linked grades, including zero, and assignment completion in both views', () => {
  for (const role of ['student', 'instructor']) {
    const before = state(role)
    const unrelated = newer(before, (d) => {
      d.grades.push({ studentId: sid, taskId: 'cs-301-next4', points: 10 })
      d.preferences[circle] = 'yes'
    })
    assert.equal(canKeepDraft(study, before, unrelated), true)
    assert.equal(canKeepDraft(goal, before, unrelated), true)
    const scored = newer(before, (d) => d.grades.push({ studentId: sid, taskId, points: 0 }))
    assert.equal(canKeepDraft(study, before, scored), false)
    assert.equal(canKeepDraft({ kind: 'study', studentId: sid }, before, scored), true)
    const revised = newer(scored, (d) => (d.grades.at(-1).points = 42))
    assert.equal(canKeepDraft(study, scored, revised), false)
    const ungraded = newer(revised, (d) => d.grades.pop())
    assert.equal(canKeepDraft(study, revised, ungraded), false)
    const completed = newer(before, (d) => (d.completed[sid] = [taskId]))
    assert.equal(canKeepDraft(study, before, completed), false)
    const reopened = newer(completed, (d) => (d.completed[sid] = []))
    assert.equal(canKeepDraft(study, completed, reopened), false)
  }
})

test('preview keeps drafts across another learner’s grade, session and reminder only', () => {
  const before = state()
  const updated = newer(before, (d) => {
    d.grades.push(grade)
    const plan = { ...d.plans[0], id: 'other-plan', studentId: other }
    savePlan(d, plan, { title: plan.title, at: plan.start, read: false })
  })
  assert.equal(canKeepDraft(study, before, updated), true)
  const deletedPlan = newer(before, (d) => d.plans.shift())
  assert.equal(canKeepDraft(study, before, deletedPlan), false)
  const readReminder = newer(before, (d) => (d.reminders[0].read = true))
  assert.equal(canKeepDraft(study, before, readReminder), false)
})

test('recovery requires a valid learner in scope and an instructor for record drafts', () => {
  const before = state()
  assert.equal(canKeepDraft({ ...study, studentId: 'missing' }, before, newer(before)), false)
  const learner = state('student')
  // Exercise the profile check independently of the filtered roster.
  learner.data.students.push(before.data.students.find((s) => s.id === other))
  assert.equal(canKeepDraft({ ...study, studentId: other }, learner, newer(learner)), false)
  assert.equal(canKeepDraft(record, learner, newer(learner)), false)
})

test('all drafts close on a stale snapshot, profile change, expiry, roster change or unsafe mail state', () => {
  const before = state()
  for (const draft of [record, goal, study]) {
    for (const edit of [
      (s) => s.version--,
      (s) => (s.version = 1),
      (s) => (s.profile.role = 'student'),
      (s) => (s.profile.studentId = other),
      (s) => s.profile.expiresAt++,
      (s) => s.data.students.pop(),
      (s) => s.data.students[0].courseIds.shift(),
      (s) => (s.data.courses[0].archived = true),
      (s) => s.data.tasks.pop(),
      (s) => (s.data.emailEnabled = true),
      (s) => s.mail.push({ status: 'queued' }),
    ]) {
      const fresh = newer(before)
      edit(fresh)
      assert.equal(canKeepDraft(draft, before, fresh), false, draft.kind + ' ' + edit)
    }
    const expired = state()
    expired.profile.expiresAt = Date.now() - 1
    assert.equal(canKeepDraft(draft, expired, newer(expired)), false)
  }
})
