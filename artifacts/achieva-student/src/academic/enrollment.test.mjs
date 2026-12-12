import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropEnrollment } from './enrollment.ts'
import { linkedId } from './plan-actions.ts'

test('dropping a course clears its reassigned plan reminder and preserves unrelated records', () => {
  const data = {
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
      { id: linkedId('p1'), studentId: 'one', courseId: 'math' },
      { id: linkedId('p2'), studentId: 'one', courseId: 'math' },
      { id: 'personal', studentId: 'one' },
      { id: 'other', studentId: 'two', courseId: 'cs' },
    ],
    dismissed: ['due:one:alg', 'risk:one:calc', 'due:two:alg'],
    completed: { one: ['alg', 'calc'], two: ['alg'] },
    preferences: { 'one:view': 'week', 'two:view': 'day' },
  }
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
