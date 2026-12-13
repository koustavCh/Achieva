import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyFilters, listMail, mailPresets, mailRows, readMailList } from './mail-list.ts'

const index = (items) => new Map(items.map((item) => [item.id, item]))
const students = index([
  { id: 'one', name: 'Alex Kim', email: 'changed@example.org', courseIds: ['x', 'y', 'z'] },
  { id: 'two', name: 'Alex Kim', courseIds: ['x'] },
  { id: 'three', name: 'Zoë Díaz', courseIds: ['y'] },
])
const courses = index([
  { id: 'x', code: 'CS 9', name: 'Intro to Algorithms' },
  { id: 'y', code: 'CS 11', name: 'Data Structures' },
  { id: 'z', code: 'ART 200', name: 'Painting' },
])
const task = (id, courseId, title, kind, day) => ({
  id,
  courseId,
  title,
  kind,
  due: '2026-12-' + day + 'T12:00:00Z',
})
const tasks = index([
  task('q1', 'x', 'Quiz 2', 'Quiz', 16),
  task('q2', 'y', 'Quiz 2', 'Quiz', 15),
  task('q3', 'x', 'Quiz 10', 'Quiz', 13),
  task('p', 'z', 'Brushwork', 'Lab', 14),
])
const message = (id, studentId, taskId, status, day) => ({
  id,
  studentId,
  taskId,
  status,
  to: studentId + '@example.org',
  subject: 'Study check-in',
  createdAt: '2026-12-0' + day + 'T12:00:00Z',
})
const messages = [
  message('a', 'one', 'q1', 'sent', 1),
  message('b', 'two', 'q1', 'preview', 2),
  message('c', 'one', 'q2', 'waiting', 2),
  message('d', 'three', 'q2', 'failed', 3),
  message('e', 'one', 'q3', 'queued', 4),
  message('f', 'one', 'p', 'preview', 5),
]
const scope = (ids, match) => mailRows(messages, students, tasks, courses, { ids, match })
const rows = scope([], 'any')
const ids = (filters = {}, order = 'Newest first', source = rows) =>
  listMail(source, { ...emptyFilters, ...filters }, order)
    .map((r) => r.m.id)
    .join('')

test('Any and All check enrollment and restrict tasks to selected courses', () => {
  assert.equal(ids({}, undefined, scope(['x', 'y'], 'any')), 'edbca')
  assert.equal(ids({}, undefined, scope(['x', 'y'], 'all')), 'eca')
  assert.equal(ids({}, undefined, scope(['x', 'y', 'z'], 'all')), 'feca')
  assert.equal(ids({ students: ['two'] }, undefined, scope(['x', 'y'], 'all')), '')
})

test('recipient, task and delivery status each match by union, then intersect across groups', () => {
  const group = { students: ['one', 'two'], tasks: ['q1', 'q2'], statuses: ['Accepted', 'Waiting'] }
  assert.equal(ids(group), 'ca')
  assert.equal(ids({ ...group, statuses: ['Preview', 'Waiting'] }), 'bc')
  assert.equal(ids({ ...group, query: 'CS 11' }), 'c')
  assert.equal(ids({ students: ['two'], tasks: ['q2'] }), '')
  assert.equal(ids({ tasks: ['missing'] }), '')
  assert.equal(ids({ students: ['missing'] }), '')
  assert.equal(ids({ statuses: [] }), 'fedbca')
})

test('search normalizes whitespace, case and Unicode and includes the actual recipient', () => {
  assert.equal(ids({ query: '  Alex    KIM ' }), 'febca')
  assert.equal(ids({ query: 'Zoë Díaz'.normalize('NFD') }), 'd')
  assert.equal(ids({ query: 'one@example.org' }), 'feca')
  assert.equal(ids({ query: 'ALGORITHMS' }), 'eba')
  assert.equal(ids({ query: 'Quiz 2' }), 'dbca')
  assert.equal(ids({ query: 'Lab' }), 'f')
  assert.equal(ids({ query: 'check-in' }), 'fedbca')
})

test('Created filters include entire local days at both daylight saving transitions', () => {
  const prior = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    for (const [day, start, end] of [
      ['2026-03-08', '2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'],
      ['2026-11-01', '2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'],
    ]) {
      const first = Date.parse(start)
      const next = Date.parse(end)
      const dated = [first - 1, first, next - 1, next].map((ms, i) => ({
        m: { ...messages[i], createdAt: new Date(ms).toISOString() },
      }))
      const range = (filters) => ids(filters, 'Oldest first', dated)
      assert.equal(range({ from: day, through: day }), 'bc')
      assert.equal(range({ from: day }), 'bcd')
      assert.equal(range({ through: day }), 'abc')
      assert.equal(range({ from: end.slice(0, 10), through: day }), '')
    }
  } finally {
    if (prior === undefined) delete process.env.TZ
    else process.env.TZ = prior
  }
})

test('quick orders sort by visible labels, numeric titles and stable message ID without mutation', () => {
  const copy = structuredClone(rows)
  const expected = {
    'Newest first': 'fedbca',
    'Oldest first': 'abcdef',
    'Student A–Z': 'febcad',
    'Course A–Z': 'febadc',
    'Task A–Z': 'fdbcae',
    'Earliest deadline': 'efdcba',
    'Status A–Z': 'adfbec',
  }
  for (const order of Object.keys(mailPresets)) {
    assert.equal(ids({}, order), expected[order])
    assert.equal(ids({}, order, [...rows].reverse()), expected[order])
  }
  assert.deepEqual(rows, copy)
})

test('advanced levels break ties in priority order and keep records with missing task details last', () => {
  const asc = (field) => ({ field, direction: 'asc' })
  const desc = (field) => ({ field, direction: 'desc' })
  assert.equal(ids({}, [asc('student'), desc('course'), asc('created')]), 'cabefd')
  assert.equal(ids({}, [desc('kind'), asc('due'), asc('student')]), 'ecdbaf')
  const history = [...rows, { m: message('g', 'former', 'archived', 'sent', 6) }]
  assert.equal(ids({}, [desc('due')], history), 'badcfeg')
  assert.equal(ids({}, [asc('due')], history), 'efdcbag')
  assert.equal(ids({ query: 'former@example.org' }, 'Student A–Z', history), 'g')
})

test('legacy accepted messages display original details even when the course is archived', () => {
  const m = {
    ...messages[0],
    body: 'Here’s a study reminder for this task.\n\nCS 90 · Earlier title · Section B · Fall 2026\nOld title (Quiz)\nDue Thu, 17 Dec 2026 17:00:00 UTC\n\nReview notes.',
  }
  const [r] = mailRows([m], students, new Map(), new Map(), { ids: [], match: 'any' })
  assert.equal(r.task.title, 'Old title')
  assert.equal(r.task.due, '2026-12-17T17:00:00.000Z')
  assert.equal(r.course.code, 'CS 90')
  for (const query of ['Earlier title', 'Section B', 'Fall 2026', '2026-12-17', '17 Dec 2026'])
    assert.equal(ids({ query }, 'Newest first', [r]), m.id)
})

test('email history restores only filters and valid ordering, never pending send actions', () => {
  const filters = {
    ...emptyFilters,
    query: 'sample',
    tasks: ['q2'],
    students: ['one'],
    from: '2026-09-10',
    statuses: ['Accepted'],
  }
  const order = [
    { field: 'status', direction: 'asc' },
    { field: 'due', direction: 'desc' },
  ]
  assert.deepEqual(readMailList({ filters, order, checked: ['one'], review: true }), {
    filters,
    order,
  })
  for (const value of [
    null,
    {},
    { filters: { query: 5, from: '2026-02-30', students: [null], statuses: ['sent'] } },
    { order: [null] },
    { order: [...order, ...order] },
    { order: 'constructor' },
  ])
    assert.deepEqual(readMailList(value), { filters: emptyFilters, order: 'Newest first' })
})
