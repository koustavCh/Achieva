import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropEnrollment } from './enrollment.ts'
import { linkedId, saveReminder } from './plan-actions.ts'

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
