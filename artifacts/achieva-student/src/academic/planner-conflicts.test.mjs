import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scheduleIssues } from './planner-conflicts.ts'
const student = { id: 's', courseIds: ['cs-301', 'bio'] }
const time = (h, m = 0) => new Date(2026, 11, 14, h, m)
const iso = (h, m = 0) => time(h, m).toISOString()
const plan = {
  id: 'p',
  courseId: 'bio',
  title: 'Break',
  start: iso(8),
  studentId: 's',
  minutes: 30,
  done: false,
}
const data = {
  courses: [
    { id: 'cs-301', code: 'CS' },
    { id: 'bio', code: 'BIO' },
  ],
  completed: {},
  grades: [],
  tasks: [{ id: 't', courseId: 'bio', due: iso(9, 20), title: 'Report' }],
  plans: [plan, { ...plan, id: 'z', studentId: 'b' }, { ...plan, id: 'q', done: true }],
}
const check = (dates, min, skip = [], link) =>
  scheduleIssues(data, student, dates, min, skip, link).map((x) => x.kind)
test('find conflicts across courses, ignore self, duplicates, completed work and other students', () => {
  assert.deepEqual(check([time(8, 30)], 30), [])
  assert.deepEqual(check([time(8)], 30), ['Study plan'])
  assert.deepEqual(check([time(8)], 30, [plan]), [])
  assert.deepEqual(check([time(8, 20)], 90), ['Study plan', 'Class', 'Deadline'])
  assert.deepEqual(check([time(9, 20)], 30, [], 't'), ['Class'])
  assert.deepEqual(check([time(9, 20)], 30), ['Class', 'Deadline'])
  assert.deepEqual(check([time(9)], 20), ['Class'])
})
test('detect next-day clashes, later repeats and overlapping occurrences', () => {
  assert.deepEqual(check([time(-1)], 600), ['Study plan'])
  assert.deepEqual(check([time(-1)], 625), ['Study plan', 'Class', 'Deadline'])
  assert.deepEqual(check([time(-12), time(8)], 60), ['Study plan'])
  assert.deepEqual(check([time(15), time(15, 30)], 60), ['Series'])
})
