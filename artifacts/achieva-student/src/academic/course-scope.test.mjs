import test from 'node:test'
import assert from 'node:assert/strict'
import {
  toggleCourse,
  normalizeScope,
  unrestricted,
  matchesStudent,
  includesCourse,
  focusedCourse,
  matchesMessage,
} from './course-scope.ts'
import { unreadAlerts } from './plan-actions.ts'
const available = ['a', 'b', 'c']
const both = { ids: ['a', 'b'], match: 'all' }
test('course choices toggle independently and removing the last choice restores the full roster', () => {
  let next = toggleCourse(unrestricted, 'b', available)
  assert.deepEqual(next, { ids: ['b'], match: 'any' })
  next = toggleCourse(next, 'a', available)
  assert.deepEqual(next, { ids: ['a', 'b'], match: 'any' })
  next = toggleCourse(both, 'a', available)
  assert.deepEqual(next, { ids: ['b'], match: 'any' })
  assert.deepEqual(toggleCourse(next, 'b', available), unrestricted)
  assert.equal(matchesStudent(unrestricted, { courseIds: ['c'] }), true)
})
test('checking all visible courses can require enrollment in all of them', () => {
  const all = toggleCourse(both, 'c', available)
  assert.equal(matchesStudent(all, { courseIds: ['a', 'b'] }), false)
  assert.equal(matchesStudent(all, { courseIds: ['a', 'b', 'c'] }), true)
  assert.equal(includesCourse({ ids: ['b'], match: 'any' }, 'a'), false)
})
test('restored filters reject invalid or removed courses and exclude unavailable student sections', () => {
  assert.deepEqual(normalizeScope({ ids: ['d', 'd', 'x'], match: 'all' }, available), unrestricted)
  assert.deepEqual(normalizeScope({ ids: ['c', 'b', 'b', 'a', 'x'], match: 'all' }, ['b', 'c'], true), {
    ids: ['b', 'c'],
    match: 'any',
  })
  assert.deepEqual(normalizeScope({ ids: 'b' }, available), unrestricted)
  assert.deepEqual(normalizeScope(null, available), unrestricted)
})
test('course drilldown focuses the task list without expanding the selected roster', () => {
  assert.equal(focusedCourse(both, 'a'), 'a')
  assert.equal(focusedCourse(both, 'c'), '')
  assert.equal(focusedCourse(unrestricted, 'a'), 'a')
  assert.equal(focusedCourse({ ids: ['a'], match: 'any' }, 'a'), 'a')
  assert.equal(focusedCourse({ ids: ['b'], match: 'any' }, 'a'), '')
  assert.equal(matchesStudent(both, { courseIds: ['a'] }), false)
})
test('message filtering and notification counts respect courses and retain personal reminders', () => {
  assert.equal(matchesMessage(both, { courseIds: ['a'] }, { courseId: 'a' }), false)
  assert.equal(matchesMessage(both, { courseIds: ['a', 'b'] }, { courseId: 'b' }), true)
  assert.equal(matchesMessage(both, { courseIds: ['a', 'b', 'c'] }, { courseId: 'c' }), false)
  assert.equal(matchesMessage(both, undefined, undefined), false)
  assert.equal(matchesMessage(unrestricted, undefined, undefined), true)
  const data = {
    students: [{ id: 's', courseIds: available }],
    tasks: [],
    plans: [],
    grades: [],
    completed: {},
    dismissed: [],
    reminders: ['a', 'c', undefined].map((courseId, i) => ({
      id: String(i),
      studentId: 's',
      courseId,
      at: '2026-01-01T00:00:00Z',
      read: false,
    })),
  }
  const now = Date.parse('2026-06-01T00:00:00Z')
  assert.equal(unreadAlerts(data, 's', [], now, both), 2)
  assert.equal(unreadAlerts(data, 's', [], now), 3)
})
