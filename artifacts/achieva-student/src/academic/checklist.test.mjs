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
const run = (change, done = false) =>
  taskResults(rows, { ...checklistDefaults, ...change }, now, (x) => x, risks, done)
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
