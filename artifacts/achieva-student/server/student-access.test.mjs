import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
import { workspaceUpdate } from '../src/academic/workspace-update.ts'
import { calculateRisks } from '../src/academic/risk.ts'
import { removePlans, savePlan, setPlanDone } from '../src/academic/plan-actions.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { seedData } = await import('../src/academic/seed.ts')
const { studentData, applyStudentChanges } = await import('./student-access.ts')
const { validate, Problem } = await import('./validation.ts')
hooks.deregister()

const sid = 'st-01'
const other = 'st-02'
const currentTask = 'cs-301-next0'
const archivedTask = 'bio-115-next1'
const denied = (e) => e instanceof Problem && e.status === 403
const wire = (v) => JSON.parse(JSON.stringify(v))

function fixture() {
  const d = seedData()
  d.emailEnabled = true
  d.students[2].demo = false
  d.courses[1].archived = true
  d.preferences = {
    [other + ':target']: '10',
    [other + ':circle:cs-301']: 'yes',
    [sid + ':favorite:bio-115']: 'yes',
  }
  d.completed = { [sid]: [archivedTask], [other]: [currentTask] }
  d.dismissed = ['risk:' + other + ':' + currentTask, 'due:' + sid + ':' + archivedTask]
  d.plans.push({ ...d.plans[0], id: 'other-plan', studentId: other, title: 'Private study plan' })
  d.reminders.push({
    id: 'other-alert',
    studentId: other,
    title: 'Private reminder',
    at: d.plans[0].start,
    read: false,
  })
  validate(d)
  return d
}

function save(d, edit) {
  const before = wire(studentData(d, sid))
  const next = structuredClone(before)
  edit(next)
  const changes = wire(workspaceUpdate(before, next))
  assert(!('studyPeers' in changes.fields))
  const merged = applyStudentChanges(d, sid, changes)
  validate(merged, d)
  return merged
}

test('a student sees only personal academic records and the same estimates as the instructor', () => {
  const d = fixture()
  const view = wire(studentData(d, sid))
  assert.deepEqual(
    view.students.map((s) => s.id),
    [sid],
  )
  assert(!view.students[0].courseIds.includes('bio-115'))
  assert(!view.courses.some((c) => c.archived))
  assert(view.grades.every((g) => g.studentId === sid))
  assert(view.plans.every((p) => p.studentId === sid))
  assert.deepEqual(view.reminders, [])
  assert.deepEqual(view.dismissed, [])
  assert.deepEqual(view.completed, { [sid]: [] })
  assert.deepEqual(view.preferences, {})
  assert.equal(view.emailEnabled, false)
  const time = Date.now()
  assert.deepEqual(
    calculateRisks(view, time),
    calculateRisks(d, time).filter((r) => r.studentId === sid),
  )
  const peers = view.studyPeers
  assert.deepEqual(
    peers.find((peer) => peer.name === 'Ari K.'),
    {
      name: 'Ari K.',
      courseIds: ['cs-301', 'math-240'],
      circleIds: ['cs-301'],
    },
  )
  assert(!JSON.stringify(view).includes(other))
  assert(!JSON.stringify(view).includes(d.students[1].email))
  assert(!JSON.stringify(view).includes('Jordan'))
  assert(!JSON.stringify(view).includes('Private study plan'))
})

test('student updates preserve peer work, archived activity, course grades, and email delivery settings', () => {
  const d = fixture()
  const original = structuredClone(d)
  const updated = save(d, (draft) => {
    const plan = { ...draft.plans[0], id: 'new-plan', title: 'My next session' }
    savePlan(draft, plan, { title: plan.title, at: plan.start, read: false })
    draft.completed[sid].push(currentTask)
    draft.dismissed.push('risk:' + sid + ':' + currentTask)
    draft.preferences[sid + ':circle:cs-301'] = 'yes'
    draft.preferences[sid + ':favorite:math-240'] = 'yes'
    draft.preferences[sid + ':target'] = '20'
  })
  assert.deepEqual(d, original)
  assert.equal(updated.emailEnabled, true)
  assert.deepEqual(updated.grades, d.grades)
  assert.deepEqual(updated.completed[other], d.completed[other])
  assert.deepEqual(updated.completed[sid], [archivedTask, currentTask])
  assert.deepEqual(updated.preferences, {
    ...d.preferences,
    [sid + ':circle:cs-301']: 'yes',
    [sid + ':favorite:math-240']: 'yes',
    [sid + ':target']: '20',
  })
  assert.deepEqual(updated.dismissed, [...d.dismissed, 'risk:' + sid + ':' + currentTask])
  assert(!('studyPeers' in updated))
  const finished = save(updated, (draft) => setPlanDone(draft, 'new-plan', true))
  assert(finished.reminders.find((r) => r.id === 'plan-new-plan').read)
  const reopened = save(finished, (draft) => setPlanDone(draft, 'new-plan', false))
  assert(!reopened.reminders.find((r) => r.id === 'plan-new-plan').read)
  const cleared = save(reopened, (draft) => {
    removePlans(draft, sid, () => true)
    draft.completed[sid] = []
    draft.dismissed = []
    draft.preferences = {}
  })
  assert.deepEqual(
    cleared.plans,
    d.plans.filter((p) => p.id !== 'p1'),
  )
  assert.deepEqual(cleared.reminders, d.reminders)
  assert.deepEqual(cleared.completed, d.completed)
  assert.deepEqual(cleared.preferences, d.preferences)
  assert.deepEqual(cleared.dismissed, d.dismissed)
})

test('student saves reject instructor controls, hidden records and cross-user changes', () => {
  const d = fixture()
  const before = structuredClone(d)
  const plan = d.plans[0]
  const disguisedPeerPlan = { ...plan, id: 'other-plan' }
  for (const fields of [
    { students: d.students },
    { courses: [] },
    { tasks: [] },
    { emailEnabled: true },
    { studyPeers: [] },
    { preferences: { [other + ':target']: '12' } },
    { preferences: { [sid + ':favorite:bio-115']: 'yes' } },
    { preferences: { [sid + ':target']: 'unknown' } },
    { preferences: { [sid + ':admin']: 'yes' } },
    { plans: [{ ...plan, studentId: other }] },
    { plans: [disguisedPeerPlan] },
    { plans: [d.plans[1]] },
    { plans: [{ ...plan, id: 'p2' }] },
    { plans: [{ ...plan, unrelated: 'value' }] },
    { reminders: [d.reminders[1]] },
    { reminders: [d.reminders[0]] },
    { completed: { [other]: [] } },
    { completed: { [sid]: [archivedTask] } },
    { dismissed: ['due:' + other + ':' + currentTask] },
    { dismissed: ['risk:' + sid + ':' + archivedTask] },
    { plans: null },
    { reminders: [null] },
    { completed: { [sid]: null } },
  ]) {
    assert.throws(() => applyStudentChanges(d, sid, { fields, grades: [] }), denied)
  }
  assert.throws(
    () => applyStudentChanges(d, sid, { fields: {}, grades: [[sid, currentTask, 10]] }),
    denied,
  )
  assert.deepEqual(d, before)
})

test('a missing or non-sample student cannot open another profile or save records', () => {
  const d = fixture()
  for (const id of ['missing', d.students[2].id]) {
    assert.throws(() => studentData(d, id), denied)
    assert.throws(() => applyStudentChanges(d, id, { fields: {}, grades: [] }), denied)
  }
})

test('with all courses archived, personal alerts still work without exposing hidden history', () => {
  const d = fixture()
  for (const c of d.courses) c.archived = true
  const view = studentData(d, sid)
  assert.equal(view.students[0].id, sid)
  for (const key of ['courses', 'tasks', 'grades', 'plans', 'reminders', 'studyPeers'])
    assert.deepEqual(view[key], [])
  const personal = {
    id: 'personal',
    studentId: sid,
    title: 'Read',
    at: d.plans[0].start,
    read: false,
  }
  const next = save(d, (draft) => draft.reminders.push(personal))
  assert.deepEqual(next.reminders, [...d.reminders, personal])
  assert.deepEqual(studentData(next, sid).reminders, [personal])
})

test('a student cannot read or mark tasks due before their enrollment', () => {
  const d = fixture()
  const task = { ...d.tasks[0], id: 'early', due: '2002-01-01T00:00:00Z' }
  d.tasks.push(task)
  d.students[0].enrolledAt = { [task.courseId]: '2003-01-01T00:00:00Z' }
  validate(d)
  assert(!studentData(d, sid).tasks.some((t) => t.id === task.id))
  assert.throws(
    () => applyStudentChanges(d, sid, { fields: { completed: { [sid]: [task.id] } }, grades: [] }),
    denied,
  )
})
