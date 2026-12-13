import test from 'node:test'
import assert from 'node:assert/strict'
import {
  localDeadline,
  reminderDetail,
  taskDescription,
  taskMatches,
  taskScopeSummary,
} from './task-details.ts'

const course = { id: 'math', code: 'MATH 240', name: 'Linear Algebra' }
const task = {
  id: 'task-a123456',
  title: 'Eigenvalues practice',
  courseId: course.id,
  kind: 'Assignment',
  maxPoints: 50,
  due: '2026-12-14T17:00:00.000Z',
}

test('task labels show the deadline year, local time and maximum points', () => {
  const other = { ...task, id: 'different', due: '2027-12-14T17:00:00.000Z', maxPoints: 100 }
  const choices = [task, other]
  const one = taskDescription(task, choices)
  const two = taskDescription(other, choices)
  assert.match(one, /2026.*\d+:\d\d\s[AP]M · 50 pts$/)
  assert.match(two, /2027.*\d+:\d\d\s[AP]M · 100 pts$/)
  assert.notEqual(one, two)
})

test('exact duplicates get stable references even with identical final six characters', () => {
  const twin = { ...task, title: 'Eigenvalues   practice', id: 'task-b123456' }
  const choices = [task, twin]
  assert.match(taskDescription(task, choices), / · Ref a123456$/)
  assert.match(taskDescription(twin, choices), / · Ref b123456$/)
  assert.equal(taskDescription(task, choices), taskDescription(task, [twin, task]))
  for (const change of [{ courseId: 'other' }, { title: 'different' }, { maxPoints: 10 }]) {
    assert.doesNotMatch(taskDescription(task, [task, { ...twin, ...change }]), / · Ref /)
  }
})

test('task search accepts full course names, course codes, types and titles', () => {
  for (const needle of ['math 240', ' LINEAR   Algebra ', 'assignment', 'Eigenvalues', '']) {
    assert.ok(taskMatches(task, course, needle))
  }
  assert.ok(taskMatches(task, undefined, 'practice'))
  assert.ok(!taskMatches(task, course, 'cs 301'))
})

test('count everyone eligible by the deadline, including outside the current selection', () => {
  const a = { id: 'a', courseIds: ['math'] }
  const b = { id: 'b', courseIds: ['math', 'other'], enrolledAt: { math: task.due } }
  const c = { id: 'c', courseIds: ['math'], enrolledAt: { math: '2026-12-14T17:00:00.001Z' } }
  const d = { id: 'd', courseIds: ['other'] }
  const all = [a, b, c, d]
  assert.deepEqual(taskScopeSummary(all, [a], task), { total: 2, outside: 1, removed: 0 })
  const earlier = { ...task, due: '2026-12-14T16:59:59.999Z' }
  assert.deepEqual(taskScopeSummary(all, [b], earlier, task), { total: 1, outside: 1, removed: 1 })
  assert.deepEqual(taskScopeSummary(all, all, task), { total: 2, outside: 0, removed: 0 })
  assert.deepEqual(taskScopeSummary([], [], task), { total: 0, outside: 0, removed: 0 })
})

test('reject a skipped local hour and preserve an existing deadline during the repeated hour', (t) => {
  const old = process.env.TZ
  t.after(() => {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  })
  process.env.TZ = 'America/New_York'
  assert.equal(localDeadline(''), null)
  assert.equal(localDeadline('2027-03-14T01:59'), '2027-03-14T06:59:00.000Z')
  assert.equal(localDeadline('2027-03-14T02:30'), null)
  assert.equal(localDeadline('2027-03-14T03:00'), '2027-03-14T07:00:00.000Z')
  const laterOccurrence = '2027-11-07T06:30:09.000Z'
  assert.equal(localDeadline('2027-11-07T01:30', laterOccurrence), laterOccurrence)
  process.env.TZ = 'UTC'
  assert.equal(localDeadline('2027-03-14T02:30'), '2027-03-14T02:30:00.000Z')
})

test('duplicate tasks stay distinct in a repeated local hour and use the same references in mail', () => {
  const early = { ...task, due: '2027-11-07T05:30:00Z' }
  const late = { ...task, id: 'task-b123456', due: '2027-11-07T06:30:00Z' }
  const tasks = [early, late]
  assert.notEqual(taskDescription(early, tasks), taskDescription(late, tasks))
  assert.notEqual(reminderDetail(early, tasks), reminderDetail(late, tasks))
  for (const t of tasks) assert.ok(taskDescription(t, tasks).endsWith(reminderDetail(t, tasks)))
})
