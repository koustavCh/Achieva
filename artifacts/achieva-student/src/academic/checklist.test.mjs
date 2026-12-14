import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checklistDefaults, taskResults } from './checklist.ts'
const now = Date.parse('2026-12-15T17:00:00Z')
const rows = ['Quiz', 'Lab', 'Exam', 'Other', 'Project', 'Assignment'].map((kind, i) => ({
  id: String(i),
  courseId: i % 2 ? 'bio' : 'cs',
  title: 'Task ' + (6 - i),
  kind,
  due: new Date(now + [-1, 0, 1, 86400000, 604800000, 604800001][i]).toISOString(),
}))
const risks = new Map(
  rows.map((t, i) => [t.id, { level: i > 2 ? 'High' : 'Low', probability: i / 6 }]),
)
const sections = new Map(['cs', 'bio'].map((code) => [code, { code, name: code, section: '01' }]))
const run = (change, done = false) =>
  taskResults(rows, { ...checklistDefaults, ...change }, now, sections, risks, done)
    .map((t) => t.id)
    .join('')
test('combined checklist search, levels, date boundaries and types', () => {
  assert.equal(run({ when: 'late' }), '01')
  assert.equal(run({ when: 'week' }), '234')
  assert.equal(run({ when: 'future' }), '5')
  assert.equal(run({ types: ['Quiz', 'Exam', 'Other'], levels: ['Low'], query: 'CS task' }), '02')
  assert.equal(run({ levels: ['High'], when: 'week', query: 'task bio' }), '3')
  assert.equal(run({ levels: ['High'], when: 'late' }, true), '012345')
})
test('all six checklist sort orders are deterministic and leave input unchanged', () => {
  for (const [order, ids] of Object.entries({
    soon: '012345',
    late: '543210',
    title: '543210',
    kind: '521340',
    risk: '543210',
    course: '135024',
  })) {
    assert.equal(run({ order }), ids)
  }
  assert.equal(rows[0].id, '0')
})

import { deadline } from './grade-filters.ts'
import { matchesDeadline } from './signal-deadline.ts'
import { displayCourses, matchesCourseQuery } from './course-identity.ts'

test('open work due today matches Risk and Gradebook at the deadline and local midnight', () => {
  const at = +new Date(2026, 11, 13, 15)
  const midnight = +new Date(2026, 11, 14)
  const tasks = [at - 1, at, at + 1, midnight - 1, midnight].map((due, i) => ({
    ...rows[i],
    due: new Date(due).toISOString(),
  }))
  const filter = (when, done = false) =>
    taskResults(tasks, { ...checklistDefaults, when }, at, sections, risks, done)
  const today = filter('today')
  assert.deepEqual(today, tasks.slice(2, 4))
  assert.deepEqual(
    today,
    tasks.filter((t) => deadline(Date.parse(t.due), at) === 'Due today'),
  )
  assert.deepEqual(
    today,
    tasks.filter((t) => matchesDeadline(Date.parse(t.due), true, at, 'today')),
  )
  assert.deepEqual(filter('late'), tasks.slice(0, 2))
  assert.deepEqual(filter('today', true), tasks.slice(0, 4))
})

test('task searches use the enrollment section and term even without a visible sibling', () => {
  const course = { id: 'cs', code: 'CS 301', section: '01', name: 'Algorithms' }
  const other = { ...course, id: 'bio', section: '02' }
  for (const courses of [[course], displayCourses([course, other])]) {
    const map = new Map(courses.map((c) => [c.id, c]))
    for (const query of ['CS 301 section 01', 'cs301 sec 1', 'section 001 algorithms']) {
      const tasks = taskResults(rows, { ...checklistDefaults, query }, now, map, risks, false)
      assert.deepEqual(
        tasks.map((t) => t.id),
        ['0', '2', '4'],
      )
    }
  }
  const fall = { ...course, semester: 'Fall', year: 2026 }
  assert.equal(matchesCourseQuery(fall, 'cs 301 section 1 fall 2027', 'quiz dec 2027'), false)
  assert.equal(matchesCourseQuery(fall, 'cs 301 section 1 fall 2026', 'quiz dec 2027'), true)
})
