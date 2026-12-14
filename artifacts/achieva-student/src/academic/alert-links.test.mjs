import assert from 'node:assert/strict'
import test from 'node:test'
import { dropEnrollment } from './enrollment.ts'
import { followingPlans, saveSeries } from './plan-series.ts'
import {
  alertsFor,
  linkedReminder,
  reminderReadAt,
  removePlans,
  savePlan,
  saveReminder,
  setPlanDone,
  unlinkDeletedTask,
  unreadAlerts,
} from './plan-actions.ts'

const sid = 'learner'
const time = Date.parse('2026-12-14T15:00Z')
const iso = (minutes) => new Date(time + minutes * 60_000).toISOString()
const courseId = 'cs'
const taskId = 'review'
const base = { studentId: sid, courseId, taskId }
function fixture() {
  return {
    students: [{ id: sid, courseIds: [courseId, 'bio'] }],
    tasks: [
      { id: taskId, courseId, due: iso(7 * 1440) },
      { id: 'other', courseId: 'bio', due: iso(8 * 1440) },
    ],
    plans: [],
    reminders: [],
    dismissed: [],
    grades: [],
    completed: {},
    preferences: {},
  }
}

test('changing the lead on a single session retains a custom title and rearms only a changed instant', () => {
  const d = fixture()
  const plan = { ...base, id: 'one', start: iso(60), title: 'Study', minutes: 45, done: false }
  savePlan(d, plan, { title: 'Pack notes', read: true, at: iso(45) })
  for (const lead of [15, 0, 30]) {
    const updated = { ...plan, title: 'Review' }
    saveSeries(d, updated, [new Date(plan.start)], [d.plans[0]], {
      leadMs: lead * 60_000,
      title: updated.title,
    })
    assert.equal(d.reminders.length, 1)
    const alarm = linkedReminder(d, updated)
    assert.equal(alarm.title, 'Pack notes')
    assert.equal(alarm.at, iso(60 - lead))
    assert.equal(alarm.read, lead === 15)
  }
})

test('following sessions retain their own titles and skip finished sessions and detached reminders', () => {
  const d = fixture()
  for (const [i, title] of [
    'First list',
    'Study',
    'Last list',
    'Completed',
    'Independent',
  ].entries()) {
    const plan = {
      ...base,
      id: 'p' + i,
      seriesId: 'daily',
      start: iso(i * 1440),
      title: 'Study',
      minutes: 30,
      done: false,
    }
    savePlan(d, plan, { title, at: iso(i * 1440 - 30), read: false })
  }
  setPlanDone(d, 'p3', true)
  saveReminder(d, { ...d.reminders[4], courseId: undefined, taskId: undefined })
  const before = structuredClone(d.reminders)
  const group = followingPlans(d.plans, d.plans[0])
  saveSeries(
    d,
    { ...group[0], title: 'New study' },
    group.map((p) => new Date(p.start)),
    group,
    { leadMs: 300_000, title: 'New study' },
  )
  assert.deepEqual(
    group.map((p) => linkedReminder(d, p).title),
    ['First list', 'New study', 'Last list', 'New study'],
  )
  for (const p of group)
    assert.equal(Date.parse(linkedReminder(d, p).at), Date.parse(p.start) - 300_000)
  assert.deepEqual(
    d.reminders.find((r) => r.id === 'plan-p3'),
    before[3],
  )
  assert.deepEqual(
    d.reminders.find((r) => r.title === 'Independent'),
    before[4],
  )
  assert.equal(d.reminders.length, 6)
})

test('task-only reminders use the assigned course for visibility, edits, withdrawal and task removal', () => {
  const d = fixture()
  d.reminders.push(
    { id: 'old', studentId: sid, taskId, title: 'Book', at: iso(0), read: false },
    { id: 'personal', studentId: sid, title: 'Lunch', at: iso(-5), read: false },
  )
  const existing = structuredClone(d)
  const alert = alertsFor(d, sid, [], time).find((a) => a.id === 'old')
  assert.equal(alert.courseId, courseId)
  assert.equal(alert.reminder.courseId, courseId)
  assert.equal(unreadAlerts(d, sid, [], time, { ids: ['bio'] }), 1)
  assert.equal(unreadAlerts(d, sid, [], time, { ids: [courseId] }), 2)
  assert.deepEqual(d, existing)
  saveReminder(d, { ...d.reminders[0], title: 'Notes' })
  assert.equal(d.reminders[0].courseId, courseId)
  unlinkDeletedTask(existing, taskId)
  existing.tasks = existing.tasks.filter((t) => t.id !== taskId)
  assert.equal(existing.reminders[0].courseId, courseId)
  assert.equal(existing.reminders[0].taskId, undefined)
  for (const data of [d, existing]) {
    dropEnrollment(data, sid, [courseId])
    assert.deepEqual(
      data.reminders.map((r) => r.id),
      ['personal'],
    )
  }
})

test('a task-only reminder stays linked to the matching plan, never to a moved plan', () => {
  const d = fixture()
  const p = { ...base, id: 'old', title: 'Review', minutes: 60, start: iso(0), done: true }
  d.plans.push(p)
  d.reminders.push({
    id: 'plan-old',
    studentId: sid,
    taskId,
    at: iso(-5),
    title: 'Pack',
    read: false,
  })
  assert.equal(alertsFor(d, sid, [], time).length, 0)
  setPlanDone(d, p.id, false)
  assert.equal(unreadAlerts(d, sid, [], time), 1)
  d.reminders[0].taskId = 'other'
  removePlans(d, sid, () => true)
  assert.equal(d.reminders[0].courseId, 'bio')
  assert.equal(d.reminders[0].taskId, 'other')
  assert.notEqual(d.reminders[0].id, 'plan-old')
})

test('a rename with an equivalent UTC offset preserves the read flag and unchanged saves keep row order', () => {
  const d = fixture()
  const r = {
    id: 'first',
    studentId: sid,
    title: 'Read',
    read: true,
    at: '2026-12-14T10:00:00-05:00',
  }
  d.reminders.push(r, { ...r, id: 'second' })
  saveReminder(d, { ...r, at: iso(0), read: reminderReadAt(r, time) })
  assert.equal(d.reminders[0], r)
  saveReminder(d, { ...r, title: 'Review', at: iso(0), read: reminderReadAt(r, time) })
  assert.deepEqual(
    d.reminders.map((a) => [a.id, a.read]),
    [
      ['first', true],
      ['second', true],
    ],
  )
  assert.equal(reminderReadAt(r, time + 1), false)
  assert.equal(reminderReadAt(undefined, time), false)
})

test('withdrawal keeps a detached personal alert and a moved task in a retained class', () => {
  const d = fixture()
  for (const id of ['stale', 'moved', 'linked']) {
    const p = { ...base, id, start: iso(60), minutes: 30, done: false, title: 'Study' }
    if (id !== 'linked') delete p.taskId
    d.plans.push(p)
    d.reminders.push({
      id: 'plan-' + id,
      studentId: sid,
      taskId: id === 'moved' ? 'other' : taskId,
      title: id,
      at: iso(30),
      read: true,
    })
  }
  dropEnrollment(d, sid, [courseId])
  assert.equal(d.plans.length, 0)
  assert.deepEqual(
    d.reminders.map((r) => [r.title, r.courseId, r.taskId, r.read]),
    [
      ['stale', undefined, undefined, true],
      ['moved', 'bio', 'other', true],
    ],
  )
  assert.ok(d.reminders.every((r) => !r.id.startsWith('plan-')))
})
