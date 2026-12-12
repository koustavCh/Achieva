import assert from 'node:assert/strict'
import test from 'node:test'
import { rosterRows } from './roster.ts'

const all = { ids: [], match: 'any' }
const scope = (...ids) => ({ ids, match: 'any' })
const asc = (field) => ({ field, direction: 'asc' })
const desc = (field) => ({ field, direction: 'desc' })
const student = (id, courseIds = ['a'], year = 'Year 1', name = id) => ({
  id,
  name,
  email: id + '@example.org',
  courseIds,
  year,
  emailOptIn: false,
})
const cutoff = '2026-02-01T12:00:00.000Z'
const earlier = '2026-02-01T11:59:59.999Z'
const task = (id, courseId = 'a', maxPoints = 100, due = cutoff) => ({
  id,
  courseId,
  maxPoints,
  due,
  title: id,
  kind: 'Quiz',
})
const grade = (studentId, taskId, points) => ({ studentId, taskId, points })
const forecast = (studentId, taskId, probability) => ({ studentId, taskId, probability })
const data = (students, tasks = [], grades = [], completed = {}) => ({
  students,
  tasks,
  grades,
  completed,
})
const ids = (rows) => rows.map((row) => row.s.id)

test('any and all course matches scope only the grade, ungraded and risk metrics', () => {
  const db = data(
    [student('A', ['a', 'b', 'c']), student('B', ['b']), student('C', ['c'])],
    [
      task('1', 'a', 3),
      task('2', 'a', 5),
      task('3', 'b'),
      task('4', 'c'),
      task('5', 'b'),
      task('6', 'c'),
    ],
    [grade('A', '1', 1), grade('A', '2', 4), grade('A', '3', 0), grade('A', '4', 98)],
  )
  const risks = [forecast('A', '5', 0.33), forecast('A', '6', 0.8)]
  const both = scope('a', 'b')
  const rows = rosterRows(db, risks, both, '', [])
  assert.deepEqual(ids(rows), ['A', 'B'])
  const [a, b] = rows
  assert.deepEqual(
    a.byCourse,
    new Map([
      ['a', [(1 / 3) * 100, 80]],
      ['b', [0]],
    ]),
  )
  assert.deepEqual(a.values, [(1 / 3) * 100, 80, 0])
  assert.equal(a.mean, ((1 / 3) * 100 + 80) / 3)
  assert.equal(a.risk, 0.33)
  assert.equal(a.ungraded, 1)
  assert.equal(a.courseCount, 3)
  assert.deepEqual(b.byCourse, new Map([['b', []]]))
  assert.equal(b.mean, null)
  assert.equal(b.risk, null)
  assert.equal(b.ungraded, 2)
  assert.deepEqual(rosterRows(db, risks, { ...both, match: 'all' }, '', []), [a])
  const unrestricted = rosterRows(db, risks, { ids: [], match: 'all' }, '', [])
  assert.deepEqual(ids(unrestricted), ['A', 'B', 'C'])
  assert.equal(unrestricted[0].risk, 0.8)
  assert.equal(unrestricted[0].ungraded, 2)
  assert.equal(unrestricted[0].values.length, 4)
})

test('only assigned tasks are counted, including the exact enrollment instant', () => {
  const s = { ...student('A', ['a', 'b']), enrolledAt: { a: cutoff } }
  const db = data(
    [s],
    [
      task('old', 'a', 100, earlier),
      task('past', 'a', 100, earlier),
      task('start'),
      task('history', 'b', 100, earlier),
      task('unassigned', 'c'),
      task('other', 'c'),
    ],
    [
      grade('A', 'old', 4),
      grade('A', 'history', 95),
      grade('A', 'unassigned', 2),
      grade('A', 'missing', 5),
    ],
  )
  const [row] = rosterRows(
    db,
    [forecast('A', 'past', 0.95), forecast('A', 'start', 0.25), forecast('A', 'other', 1)],
    all,
    '',
    [],
  )
  assert.deepEqual(row.values, [95])
  assert.equal(row.ungraded, 1)
  assert.equal(row.risk, 0.25)
  assert.deepEqual([...row.byCourse.keys()], ['a', 'b'])
})

test('risk is the highest open forecast while ungraded also counts submitted tasks', () => {
  const db = data(
    [student('A')],
    ['zero', 'submitted', 'open1', 'open2', 'unknown'].map((id) => task(id)),
    [grade('A', 'zero', 0)],
    { A: ['submitted'] },
  )
  const risks = [
    forecast('A', 'zero', 1),
    forecast('A', 'submitted', 0.99),
    forecast('A', 'open1', 0.75),
    forecast('A', 'open2', 0.2),
  ]
  const [row] = rosterRows(db, risks, all, '', [])
  assert.equal(row.mean, 0)
  assert.equal(row.ungraded, 4)
  assert.equal(row.risk, 0.75)
  db.completed.A.push('open1', 'open2')
  const [submitted] = rosterRows(db, risks, all, '', [])
  assert.equal(submitted.ungraded, 4)
  assert.equal(submitted.risk, null)
})

test('search trims and ignores case for full names, email and year within the active scope', () => {
  const db = data([
    student('sam', ['a'], 'Year 2', 'Alex Stone'),
    student('taylor', ['b'], 'Year 2', 'Alex Snow'),
  ])
  for (const needle of ['  Ex St ', 'SAM@EX', '  yEAR 2  ']) {
    assert.deepEqual(ids(rosterRows(db, [], scope('a'), needle, [])), ['sam'])
  }
  assert.deepEqual(rosterRows(db, [], all, 'unmatched', []), [])
})

test('zero is a real grade and probability, nulls sort last in either direction with secondary sorting', () => {
  const db = data(
    ['A', 'B', 'C', 'D'].map((id) => student(id)),
    [task('1'), task('2')],
    [grade('C', '1', 0), grade('D', '1', 90)],
  )
  const risks = [forecast('C', '2', 0), forecast('D', '2', 0.9)]
  for (const field of ['risk', 'average']) {
    assert.deepEqual(ids(rosterRows(db, risks, all, '', [asc(field), desc('name')])), [
      'C',
      'D',
      'B',
      'A',
    ])
    assert.deepEqual(ids(rosterRows(db, risks, all, '', [desc(field), asc('name')])), [
      'D',
      'C',
      'A',
      'B',
    ])
  }
})

test('year sorts by academic progression and places unknown years last', () => {
  const db = data(
    ['Year 4', 'Year 1', 'Year 5', 'Graduate', 'Year 3', 'Year 2', 'Unknown'].map((year) =>
      student(year, ['a'], year),
    ),
  )
  const ordered = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Graduate']
  assert.deepEqual(ids(rosterRows(db, [], all, '', [asc('year')])), [...ordered, 'Unknown'])
  assert.deepEqual(ids(rosterRows(db, [], all, '', [desc('year')])), [
    ...ordered.reverse(),
    'Unknown',
  ])
})

test('priorities are applied in order with name then ID fallback, without mutating inputs', () => {
  const db = data(
    [
      student('b', ['a', 'b'], 'Year 1', 'Pat'),
      student('c', ['a', 'b'], 'Year 1', 'Ava'),
      student('a', ['a', 'b'], 'Year 1', 'Pat'),
      student('d', ['a', 'b'], 'Year 2', 'Aaron'),
      student('e', ['a'], 'Year 2', 'Zoe'),
      student('f', ['a', 'b'], 'Year 1', 'Zara'),
    ],
    [task('1'), task('2', 'b')],
    [grade('f', '1', 20), grade('e', '1', 50)],
  )
  const args = [
    db,
    [forecast('a', '1', 0.7)],
    scope('a'),
    '',
    [desc('courses'), asc('year'), asc('ungraded')],
  ]
  const saved = structuredClone(args)
  const expected = ['f', 'c', 'a', 'b', 'd', 'e']
  assert.deepEqual(ids(rosterRows(...args)), expected)
  assert.deepEqual(args, saved)
  db.students.reverse()
  assert.deepEqual(ids(rosterRows(...args)), expected)
  assert.deepEqual(ids(rosterRows(db, [], all, '', [])), ['d', 'c', 'a', 'b', 'f', 'e'])
})

test('student and task IDs with delimiters cannot share grades or forecasts', () => {
  const db = data(
    [student('a:b'), student('a')],
    [task('c'), task('b:c')],
    [grade('a:b', 'c', 70), grade('a', 'b:c', 85)],
  )
  const rows = rosterRows(db, [], all, '', [])
  assert.deepEqual(
    rows.map((row) => row.values),
    [[85], [70]],
  )
  const open = rosterRows(
    { ...db, grades: [] },
    [forecast('a:b', 'c', 0.3), forecast('a', 'b:c', 0.9)],
    all,
    '',
    [],
  )
  assert.deepEqual(
    open.map((row) => row.risk),
    [0.9, 0.3],
  )
})
