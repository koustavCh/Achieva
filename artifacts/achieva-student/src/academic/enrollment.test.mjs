import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeEnrollment, clearTaskReads, dropEnrollment } from './enrollment.ts'
import { upgradeAlertReads } from './task-alert.ts'
import { alertsFor, linkedId, saveReminder } from './plan-actions.ts'

function fixture() {
  return {
    tasks: [
      { id: 'alg', courseId: 'cs' },
      { id: 'calc', courseId: 'math' },
    ],
    grades: [
      { studentId: 'one', taskId: 'alg' },
      { studentId: 'two', taskId: 'alg' },
    ],
    plans: [
      { id: 'p1', studentId: 'one', courseId: 'cs' },
      { id: 'p2', studentId: 'one', courseId: 'math' },
    ],
    reminders: [
      { id: linkedId('p1'), studentId: 'one', courseId: 'cs', taskId: 'alg' },
      { id: linkedId('p2'), studentId: 'one', courseId: 'math' },
      { id: 'personal', studentId: 'one' },
      { id: 'other', studentId: 'two', courseId: 'cs' },
    ],
    dismissed: ['due:one:alg', 'risk:one:calc', 'due:two:alg'],
    completed: { one: ['alg', 'calc'], two: ['alg'] },
    preferences: { 'one:view': 'week', 'two:view': 'day' },
  }
}

test('dropping a course clears its linked reminder and preserves unrelated records', () => {
  const data = fixture()
  dropEnrollment(data, 'one', ['cs'])
  assert.deepEqual(
    data.plans.map((p) => p.id),
    ['p2'],
  )
  assert.deepEqual(
    data.reminders.map((r) => r.id),
    [linkedId('p2'), 'personal', 'other'],
  )
  assert.deepEqual(
    data.grades.map((g) => g.studentId),
    ['two'],
  )
  assert.deepEqual(data.dismissed, ['risk:one:calc', 'due:two:alg'])
  assert.deepEqual(data.completed, { one: ['calc'], two: ['alg'] })
  dropEnrollment(data, 'one', ['math'], true)
  assert.deepEqual(
    data.reminders.map((r) => r.id),
    ['other'],
  )
  assert.deepEqual(data.completed, { two: ['alg'] })
  assert.deepEqual(data.preferences, { 'two:view': 'day' })
})

for (const legacy of [false, true]) {
  for (const courseId of [undefined, 'math']) {
    test(
      'dropping the old course preserves a ' +
        (legacy ? 'legacy' : 'newly moved') +
        ' alert in ' +
        (courseId ?? 'Personal'),
      () => {
        const d = fixture()
        const moved = {
          id: linkedId('p1'),
          studentId: 'one',
          courseId,
          title: 'Study independently',
          at: '2026-09-09T11:45:00.000Z',
          read: true,
          ...(courseId && { taskId: 'calc' }),
        }
        if (legacy) d.reminders[0] = { ...moved }
        else saveReminder(d, moved)
        const unrelated = structuredClone(d.reminders.filter((r) => r.title !== moved.title))
        dropEnrollment(d, 'one', ['cs'])
        const saved = d.reminders.find((r) => r.title === moved.title)
        assert.ok(saved)
        assert.notEqual(saved.id, moved.id)
        assert.deepEqual(saved, { ...moved, id: saved.id })
        assert.deepEqual(
          d.reminders.filter((r) => r !== saved),
          unrelated,
        )
        dropEnrollment(d, 'one', ['math'])
        assert.equal(
          d.reminders.some((r) => r.id === saved.id),
          !courseId,
        )
        dropEnrollment(d, 'one', [], true)
        assert.deepEqual(d.reminders, [{ id: 'other', studentId: 'two', courseId: 'cs' }])
      },
    )
  }
}

test('a legacy Personal alert drops any stale reference to a removed task', () => {
  const d = fixture()
  delete d.reminders[0].courseId
  dropEnrollment(d, 'one', ['cs'])
  assert.equal(d.reminders.length, 4)
  assert.equal(d.reminders[0].taskId, undefined)
  assert.notEqual(d.reminders[0].id, linkedId('p1'))
})

test('leaving courses removes only the corresponding study circles and favorites', () => {
  const d = fixture()
  const keep = {
    ...d.preferences,
    'one:circle:math': 'yes',
    'one:favorite:math': 'yes',
    'two:circle:cs': 'yes',
    'two:favorite:cs': 'yes',
  }
  d.preferences = {
    ...keep,
    'one:circle:cs': 'yes',
    'one:favorite:cs': 'yes',
    'one:circle:art': 'yes',
    'one:favorite:art': 'yes',
  }
  dropEnrollment(d, 'one', ['cs', 'art'])
  assert.deepEqual(d.preferences, keep)
})

test('withdrawal and re-enrollment reopen alerts with historical IDs only for that section', () => {
  const d = fixture()
  const now = '2026-09-09T11:00:00Z'
  d.students = [{ id: 'one', courseIds: ['cs', 'math'] }, { id: 'two', courseIds: ['cs'] }]
  d.courses = [{ id: 'cs' }, { id: 'math' }]
  d.tasks.push(
    { id: 'old:task', courseId: 'cs', due: now },
    { id: 'other:alg', courseId: 'math', due: now },
  )
  const keep = ['risk:one:calc', 'due:two:alg', 'due:one|other:alg', 'due:two|old:task']
  const old = ['due:one:old:task', 'risk:one:old:task']
  d.dismissed = ['risk:one:calc', 'due:two:alg', 'due:one:other:alg', 'due:two:old:task', ...old]
  upgradeAlertReads(d)
  const due = () => alertsFor(d, 'one', [], Date.parse(now)).find((a) => a.id === 'due:one|old:task')
  assert.equal(due().read, true)
  changeEnrollment(d, 'cs', [], ['one'], true, now)
  assert.deepEqual(d.dismissed, keep)
  assert.equal(due(), undefined)
  // Simulate withdrawal on a previous release that left both receipts behind.
  d.dismissed.push(...old)
  upgradeAlertReads(d)
  changeEnrollment(d, 'cs', ['one'], [], true, now)
  assert.deepEqual(d.dismissed, keep)
  assert.equal(due().read, false)
})

test('deleting one task preserves read receipts whose IDs only share its suffix', () => {
  const d = fixture()
  d.dismissed.push('risk:one:old:alg', 'due:two:old:alg')
  clearTaskReads(d, ['one', 'two'], ['alg'])
  assert.deepEqual(d.dismissed, ['risk:one:calc', 'risk:one:old:alg', 'due:two:old:alg'])
})
