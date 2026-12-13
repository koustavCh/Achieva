import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  emptyFilters,
  listMail,
  mailPresets,
  mailRows,
  mailTaskOptions,
  readMailList,
} from './mail-list.ts'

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

test('the visible reference identifies only its task even when the other twin has no mail', () => {
  const twins = ['quiz1abcdef', 'quiz2abcdef'].map((id) => ({
    ...task(id, 'x', 'Midterm', 'Exam', 20),
    maxPoints: 100,
  }))
  const copies = twins.map((item, i) => message('copy' + i, 'one', item.id, 'preview', 1))
  for (const source of [copies, copies.slice(0, 1)]) {
    const set = mailRows(source, students, index(twins), courses, { ids: ['x'], match: 'any' })
    assert.match(set[0].dueLabel, /Ref 1abcdef$/)
    for (const query of ['Ref 1abcdef', '  REF    1ABCDEF ', '1abcdef', set[0].dueLabel])
      assert.equal(ids({ query }, undefined, set), 'copy0')
    assert.equal(ids({ query: 'Ref 1abcdef', tasks: [twins[1].id] }, undefined, set), '')
    assert.equal(ids({ query: 'Ref 1abcdef', statuses: ['Accepted'] }, undefined, set), '')
    assert.match(mailTaskOptions(set)[0].detail, /Ref 1abcdef/)
  }
})

test('renamed tasks have one option with all available names, preserving each receipt and its reference', () => {
  const current = { ...tasks.get('q1'), title: 'New project', kind: 'Project' }
  const receipt = {
    ...messages[0],
    snapshot: {
      task: { ...tasks.get('q1'), title: 'First exam', kind: 'Exam' },
      course: courses.get('x'),
      detail: ' · Ref abcdef',
    },
  }
  const legacy = {
    ...messages[0],
    id: 'l',
    body: 'Here’s a study reminder for this task.\n\nCS 9 · Intro\nOld quiz (Quiz)\nDue Thu, 17 Dec 2026 17:00:00 UTC',
  }
  const source = mailRows([receipt, legacy, messages[1]], students, index([current]), courses, {
    ids: [],
    match: 'any',
  })
  const before = structuredClone(source)
  const history = { q1: ['Old quiz', 'Practice test'], q2: ['Out of scope'] }
  const choices = mailTaskOptions(source, history)
  assert.deepEqual(choices, mailTaskOptions([...source].reverse(), history))
  assert.equal(choices.length, 1)
  assert.equal(choices[0].name, 'New project')
  assert.equal(choices[0].group, 'Project')
  for (const title of ['First exam', 'Old quiz', 'Practice test'])
    assert.ok(choices[0].detail.includes(title))
  assert.ok(!choices[0].detail.includes('Out of scope'))
  assert.ok(choices[0].keywords.includes('Ref abcdef'))
  assert.equal(ids({ tasks: ['q1'] }, undefined, source), 'bal')
  assert.equal(ids({ query: 'Ref abcdef' }, undefined, source), 'a')
  assert.equal(ids({ query: 'New project' }, undefined, source), 'b')
  assert.equal(ids({ query: 'Old quiz' }, undefined, source), 'l')
  assert.deepEqual(source, before)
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

for (const format of ['snapshot', 'legacy text']) {
  test('failed reminders retain original labels and references after edits with ' + format, () => {
    const m = {
      ...messages[0],
      status: 'failed',
      to: 'learner@fixture.school',
      retryBlocked: true,
      body:
        'Here’s a study reminder for this task.\n\nCS 90 · Earlier title · Section B · Fall 2026\n' +
        'Old final (Exam) · 20 pts · Ref abcdef\nDue Thu, 17 Dec 2026 17:00:00 UTC',
    }
    if (format === 'snapshot') {
      m.snapshot = {
        course: {
          id: 'x',
          code: 'CS 90',
          name: 'Earlier title',
          section: 'B',
          semester: 'Fall',
          year: 2026,
        },
        task: {
          ...task('q1', 'x', 'Old final', 'Exam', 17),
          due: '2026-12-17T17:00:00.000Z',
          maxPoints: 20,
        },
        detail: ' · 20 pts · Ref abcdef',
      }
    }
    const before = structuredClone(m)
    const draft = { ...messages[1], to: 'other@fixture.school', createdAt: '2026-11-01T00:00:00Z' }
    const source = mailRows([m, draft], students, tasks, courses, { ids: ['x'], match: 'any' })
    const [r] = source
    assert.equal(r.task.title, 'Old final')
    assert.equal(r.task.kind, 'Exam')
    assert.equal(r.task.due, '2026-12-17T17:00:00.000Z')
    assert.equal(r.course.code, 'CS 90')
    assert.equal(r.course.name, 'Earlier title')
    assert.match(r.dueLabel, /20 pts · Ref abcdef$/)
    assert.equal(r.historicalDetail, ' · 20 pts · Ref abcdef')
    for (const query of [
      'CS 90',
      'Earlier title',
      'Section B',
      'Fall 2026',
      'Old final',
      'Exam',
      '17 Dec 2026',
      '2026-12-17',
      'Ref abcdef',
      'abcdef',
    ]) {
      assert.equal(ids({ query }, undefined, source), 'a', query)
    }
    for (const query of ['CS 9', 'Intro to Algorithms', 'Quiz 2']) {
      assert.equal(ids({ query, statuses: ['Failed'] }, undefined, source), 'a')
    }
    assert.equal(ids({}, 'Earliest deadline', source), 'ba')
    const [choice] = mailTaskOptions(source)
    assert.equal(choice.name, 'Quiz 2')
    assert.match(choice.detail, /Old final/)
    assert.match(choice.keywords, /Ref abcdef/)
    assert.deepEqual(mailTaskOptions([...source].reverse()), [choice])
    assert.equal(mailRows([m], students, tasks, courses, { ids: ['y'], match: 'any' }).length, 0)
    assert.deepEqual(m, before)
  })
}
