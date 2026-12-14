import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alertsFor,
  assignedTasks,
  editorTask,
  isPlanReminder,
  linkedId,
  linkedReminder,
  removePlans,
  savePlan,
  saveReminder,
  setPlanDone,
  unlinkDeletedTask,
  unreadAlerts,
} from './plan-actions.ts'

const noon = Date.parse('2026-09-08T12:00:00Z')
const time = (minutes) => new Date(noon + minutes * 60_000).toISOString()
const fixture = () => ({
  students: [
    { id: 's', courseIds: ['math'] },
    { id: 'other', courseIds: ['math'] },
  ],
  plans: [
    {
      id: 'p1',
      studentId: 's',
      courseId: 'math',
      title: 'Review',
      start: time(30),
      minutes: 60,
      done: false,
    },
  ],
  reminders: [
    {
      id: linkedId('p1'),
      studentId: 's',
      courseId: 'math',
      title: 'Review',
      at: time(15),
      read: false,
    },
  ],
  tasks: [],
  completed: {},
  dismissed: [],
  grades: [],
})

for (const courseId of [undefined, 'art']) {
  const destination = courseId ?? 'Personal'
  test(
    'moving a linked alert to ' + destination + ' makes it independent of all plan controls',
    () => {
      const d = fixture()
      d.students[0].courseIds.push('art')
      const source = d.plans[0]
      const old = d.reminders[0]
      const unrelated = { ...old, id: 'unrelated' }
      d.reminders.push(unrelated)
      saveReminder(d, { ...old, courseId, title: 'Moved', at: time(-1) })
      assert.equal(d.reminders.length, 2)
      assert.equal(linkedReminder(d, source), undefined)
      const moved = structuredClone(d.reminders.find((r) => r.title === 'Moved'))
      assert.notEqual(moved.id, old.id)
      assert.equal(moved.courseId, courseId)
      assert.equal(moved.at, time(-1))
      setPlanDone(d, source.id, true)
      assert.equal(unreadAlerts(d, 's', [], noon), 1)
      setPlanDone(d, source.id, false)
      savePlan(d, { ...source, title: 'Updated' }, old)
      assert.equal(
        d.reminders.length,
        3,
        'a replacement plan alert must not overwrite the moved alert',
      )
      removePlans(d, 's', (p) => p.id === source.id)
      assert.deepEqual(d.plans, [])
      assert.deepEqual(d.reminders, [unrelated, moved])
    },
  )

  test(
    'legacy alert in ' + destination + ' remains visible when the old plan is completed or deleted',
    () => {
      const d = fixture()
      d.students[0].courseIds.push('art')
      const original = { ...d.reminders[0], courseId }
      d.reminders[0] = { ...original }
      setPlanDone(d, 'p1', true)
      assert.equal(alertsFor(d, 's', [], noon)[0].later, true)
      assert.equal(linkedReminder(d, d.plans[0]), undefined)
      removePlans(d, 's', (p) => p.id === 'p1')
      assert.equal(d.reminders.length, 1)
      assert.notEqual(d.reminders[0].id, original.id)
      assert.deepEqual(d.reminders[0], { ...original, id: d.reminders[0].id })
    },
  )
}

function withTasks(planTask = 'quiz', alertTask = planTask) {
  const d = fixture()
  d.tasks = ['quiz', 'lab'].map((id) => ({ id, courseId: 'math', title: id, due: time(5000) }))
  if (planTask) d.plans[0].taskId = planTask
  if (alertTask) d.reminders[0].taskId = alertTask
  return d
}

for (const [from, to] of [
  ['quiz', 'lab'],
  ['quiz', null],
  [null, 'lab'],
]) {
  test(
    'changing an alert from ' + from + ' to ' + to + ' detaches it within the same course',
    () => {
      const d = withTasks(from)
      const [plan] = d.plans
      const [original] = d.reminders
      saveReminder(d, { ...original, taskId: to ?? undefined, at: time(5) })
      const [moved] = structuredClone(d.reminders)
      assert.notEqual(moved.id, original.id)
      assert.equal(moved.taskId, to ?? undefined)
      assert.equal(linkedReminder(d, plan), undefined)
      savePlan(d, { ...plan, minutes: 30 })
      setPlanDone(d, plan.id, true)
      assert.equal(unreadAlerts(d, 's', [], noon + 300000), 1)
      setPlanDone(d, plan.id, false)
      removePlans(d, 's', () => true)
      assert.deepEqual(d.reminders, [moved])
    },
  )

  test(
    'legacy moved alert remains independent when the old plan changes from ' + from + ' to ' + to,
    () => {
      const d = withTasks(from, to)
      const [plan] = d.plans
      const [original] = structuredClone(d.reminders)
      assert.equal(linkedReminder(d, plan), undefined)
      setPlanDone(d, plan.id, true)
      assert.equal(alertsFor(d, 's', [], noon)[0].later, true)
      assert.equal(d.reminders[0].read, false)
      d.reminders[0].read = true
      setPlanDone(d, plan.id, false)
      assert.equal(d.reminders[0].read, true)
      const updated = { ...plan, taskId: to ?? undefined }
      savePlan(d, updated, { title: 'Replacement', at: time(10), read: false })
      assert.equal(d.reminders.length, 2)
      assert.equal(linkedReminder(d, updated).title, 'Replacement')
      removePlans(d, 's', () => true)
      assert.equal(d.reminders.length, 1)
      assert.notEqual(d.reminders[0].id, original.id)
      assert.deepEqual(d.reminders[0], { ...original, id: d.reminders[0].id, read: true })
    },
  )
}

test('editing a legacy moved reminder cannot reclaim a link even by choosing the original task', () => {
  const d = withTasks('quiz', 'lab')
  saveReminder(d, { ...d.reminders[0], taskId: 'quiz' })
  assert.equal(linkedReminder(d, d.plans[0]), undefined)
  assert.equal(d.reminders[0].taskId, 'quiz')
})

test('deleting assignments keeps genuine links and cannot create one for an independent alert', () => {
  for (const [from, to] of [
    ['quiz', 'quiz'],
    ['quiz', 'lab'],
    ['quiz', null],
    [null, 'quiz'],
  ]) {
    const d = withTasks(from, to)
    const [plan] = d.plans
    const [reminder] = d.reminders
    for (const task of d.tasks) {
      unlinkDeletedTask(d, task.id)
      assert.equal(isPlanReminder(plan, reminder), from === to)
    }
    assert.equal(reminder.taskId, undefined)
    assert.equal(plan.taskId, undefined)
    removePlans(d, 's', () => true)
    assert.equal(d.reminders.length, from === to ? 0 : 1)
  }
})

test('editing the source plan cannot reclaim an older alert reassigned to the same destination', () => {
  const d = fixture()
  d.reminders[0].courseId = 'art'
  const plan = { ...d.plans[0], courseId: 'art' }
  savePlan(d, plan, { title: 'New reminder', at: time(30), read: false })
  assert.equal(linkedReminder(d, plan).title, 'New reminder')
  assert.equal(d.reminders.length, 2)
  savePlan(d, plan)
  assert.equal(d.reminders.length, 1, 'turning off an alert should only remove the genuine link')
  assert.equal(d.reminders[0].title, 'Review')
  assert.notEqual(d.reminders[0].id, linkedId(plan.id))
})

test('moving a plan itself keeps its active link and deletion removes only that reminder', () => {
  const d = fixture()
  const plan = { ...d.plans[0], courseId: 'art' }
  const other = { ...d.reminders[0], studentId: 'other', id: 'other-reminder' }
  d.reminders.push(other)
  savePlan(d, plan, d.reminders[0])
  assert.equal(d.reminders.length, 2)
  assert.equal(linkedReminder(d, plan).courseId, 'art')
  setPlanDone(d, plan.id, true)
  assert.equal(linkedReminder(d, plan).read, true)
  removePlans(d, 's', (p) => p.id === plan.id)
  assert.deepEqual(d.reminders, [other])
})

test('completing from either screen suppresses the linked alert now and after its scheduled time', () => {
  const d = fixture()
  assert.equal(alertsFor(d, 's', [], noon)[0].later, true)
  setPlanDone(d, 'p1', true)
  assert.equal(d.plans[0].done, true)
  assert.equal(d.reminders[0].read, true)
  assert.deepEqual(alertsFor(d, 's', [], noon), [])
  assert.equal(unreadAlerts(d, 's', [], Date.parse(time(15))), 0)
  setPlanDone(d, 'p1', false)
  assert.equal(d.reminders.length, 1)
  assert.equal(alertsFor(d, 's', [], noon)[0].later, true)
  assert.equal(unreadAlerts(d, 's', [], Date.parse(time(15))), 1)
  d.reminders[0].read = true
  setPlanDone(d, 'p1', false)
  assert.equal(d.reminders[0].read, true, 'a duplicate reopen must preserve an acknowledgement')
})

test('legacy Overview records with done=true but read=false stay muted without altering unrelated reminders', () => {
  const d = fixture()
  d.plans[0].done = true
  d.reminders.push({ ...d.reminders[0], id: 'custom', at: time(-5) })
  d.reminders.push({ ...d.reminders[0], id: 'otherReminder', studentId: 'other', at: time(-5) })
  assert.deepEqual(
    alertsFor(d, 's', [], noon).map((a) => a.id),
    ['custom'],
  )
  assert.equal(unreadAlerts(d, 's', [], Date.parse(time(30))), 1)
  assert.equal(unreadAlerts(d, 'other', [], noon), 1)
  setPlanDone(d, 'p1', true)
  assert.deepEqual(
    d.reminders.map((r) => r.read),
    [true, false, false],
  )
})

test('adding, editing or rescheduling a completed plan reminder leaves it inactive until reopen', () => {
  const d = fixture()
  const reminder = d.reminders.pop()
  setPlanDone(d, 'p1', true)
  saveReminder(d, reminder)
  assert.equal(d.reminders[0].read, true)
  saveReminder(d, { ...reminder, title: 'New title', at: time(45), read: false })
  assert.equal(d.reminders.length, 1)
  assert.equal(d.reminders[0].read, true)
  assert.deepEqual(alertsFor(d, 's', [], noon), [])
  setPlanDone(d, 'p1', false)
  const [item] = alertsFor(d, 's', [], noon)
  assert.equal(item.later, true)
  assert.equal(item.title, 'New title')
  assert.equal(item.at, time(45))
  d.reminders = []
  setPlanDone(d, 'p1', true)
  setPlanDone(d, 'p1', false)
  assert.deepEqual(d.reminders, [], 'removing a linked alert is permanent')
})

test('the planner, custom alerts, risk warnings and deadline checks respect enrollment cutoffs', () => {
  const d = fixture()
  const student = d.students[0]
  student.enrolledAt = { math: time(0) }
  d.tasks = [
    { id: 'old', courseId: 'math', title: 'Past exam', due: time(-1) },
    { id: 'current', courseId: 'math', title: 'Current quiz', due: time(0) },
    { id: 'off', courseId: 'art', title: 'Other course', due: time(1) },
  ]
  d.plans[0].taskId = 'old'
  d.reminders[0].taskId = 'old'
  d.reminders.push({
    id: 'custom',
    studentId: 's',
    taskId: 'old',
    title: 'Old task',
    at: time(-2),
    read: false,
  })
  assert.deepEqual([...assignedTasks(d, student).keys()], ['current'])
  assert.deepEqual([...assignedTasks(d, d.students[1]).keys()], ['old', 'current'])
  const risks = [{ studentId: 's', taskId: 'old', level: 'High' }]
  assert.deepEqual(
    alertsFor(d, 's', risks, noon).map((a) => a.id),
    ['due:s:current'],
  )
  risks.push({ studentId: 's', taskId: 'current', level: 'High' })
  assert.deepEqual(
    alertsFor(d, 's', risks, noon).map((a) => a.id),
    ['risk:s:current'],
  )
  d.completed.s = ['current']
  assert.equal(unreadAlerts(d, 's', risks, noon), 0)
  d.completed.s = []
  d.grades.push({ studentId: 's', taskId: 'current', points: 92 })
  assert.equal(unreadAlerts(d, 's', risks, noon), 0)
})

test('plan and alert shortcuts distinguish a blank form from an invalid or unassigned task', () => {
  const task = { id: 'quiz', courseId: 'math', due: time(0) }
  const data = {
    courses: [{ id: 'math' }, { id: 'bio' }, { id: 'art', archived: true }],
    tasks: [
      task,
      { ...task, id: 'early', due: time(-1) },
      { ...task, id: 'other', courseId: 'bio' },
      { ...task, id: 'archived', courseId: 'art' },
      { ...task, id: 'gone', courseId: 'old' },
    ],
  }
  const student = { courseIds: ['math', 'art', 'old'], enrolledAt: { math: time(0) } }
  assert.equal(editorTask(data, student, []), undefined)
  assert.equal(editorTask(data, student, ['quiz']), task)
  for (const ids of [
    [''],
    [' '],
    ['early'],
    ['other'],
    ['archived'],
    ['gone'],
    ['removed'],
    ['quiz', 'quiz'],
    ['quiz', 'other'],
    ['', 'quiz'],
  ]) {
    assert.equal(editorTask(data, student, ids), null, JSON.stringify(ids))
  }
})
