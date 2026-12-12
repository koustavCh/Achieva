import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gradeFieldKeys, gradePresets, parseGradeOrder, sortGrades } from './grade-sort.ts'

const courses = [
  { id: 'x', code: 'CS 2' },
  { id: 'y', code: 'CS 10' },
]
const students = [
  { id: 'a', name: 'Ari' },
  { id: 'b', name: 'Bo' },
]
const tasks = [
  { id: 'one', title: 'Work 10', courseId: 'x', kind: 'Quiz', due: '2026-11-03T13:00Z' },
  { id: 'two', title: 'Work 2', courseId: 'y', kind: 'Exam', due: '2026-11-02T15:00Z' },
  { id: 'three', title: 'Work 1', courseId: 'x', kind: 'Lab', due: '2026-11-02T10:00-05:00' },
]
const rows = [null, 0, 90.01, 90.01, 90.02, null].map((value, i) => ({
  key: String(i),
  value,
  s: students[i % 2],
  t: tasks[Math.floor(i / 2)],
  g: value === null ? undefined : { points: value },
}))
const level = (field, direction = 'asc') => ({ field, direction })
const order = (by, risks = []) =>
  sortGrades(rows, by, courses, risks)
    .map((r) => r.key)
    .join('')

test('all six quick grade sorts retain graded status, tie breakers and stable equal scores', () => {
  assert.equal(order('recorded'), '124305')
  assert.equal(order('recent'), '012435')
  assert.equal(order('first'), '243501')
  assert.equal(order('student'), '024135')
  assert.equal(order('low'), '123405')
  assert.equal(order('high'), '423105')
  assert.equal(order('high'), order([level('score', 'desc')]))
  assert.equal(rows.map((r) => r.key).join(''), '012345')
})

test('each advanced grade priority refines ties without reordering earlier groups', () => {
  assert.equal(
    order([level('course'), level('status', 'desc'), level('student', 'desc')]),
    '501432',
  )
  assert.equal(order([level('status', 'desc'), level('course'), level('due')]), '504123')
  assert.equal(order([level('title'), level('student', 'desc')]), '543210')
  assert.equal(order([level('kind'), level('score')]), '234510')
  assert.equal(order([level('score', 'desc'), level('student', 'desc')]), '432150')
})

test('risk is per student and task, with absent estimates last in either direction', () => {
  const risks = [
    { studentId: 'a', taskId: 'one', probability: 0.4 },
    { studentId: 'b', taskId: 'one', probability: 0.5 },
    { studentId: 'a', taskId: 'two', probability: 0.9 },
    { studentId: 'b', taskId: 'two', probability: 0.4 },
  ]
  assert.equal(order([level('risk'), level('student', 'desc')], risks), '301254')
  assert.equal(order([level('risk', 'desc')], risks), '210345')
})

test('grade sorting preferences allow each field once and ignore corrupted input', () => {
  for (const key of Object.keys(gradePresets)) assert.equal(parseGradeOrder(key), key)
  const levels = gradeFieldKeys.map((field) => level(field, 'desc'))
  assert.deepEqual(parseGradeOrder(JSON.parse(JSON.stringify(levels))), levels)
  for (const input of [
    null,
    false,
    'constructor',
    'unknown',
    '__proto__',
    [],
    [null],
    [level('grade')],
    [level('course', 'reverse')],
    [level('title'), level('title', 'desc')],
    [...levels, level('score')],
    Array(1),
  ])
    assert.equal(parseGradeOrder(input), 'recorded')
})
