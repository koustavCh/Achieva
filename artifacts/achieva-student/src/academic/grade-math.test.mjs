import { test } from 'node:test'
import assert from 'node:assert/strict'
import { averageGrade, gradePercent, meanGrade, rawMeanGrade, rawScore, score } from './types.ts'
import { gradeFieldKeys, gradePresets, sortGrades } from './grade-sort.ts'
import { rosterRows } from './roster.ts'
import { calculateRisks } from './risk.ts'
import { sortSignals } from './signal-sort.ts'

const orders = [
  ...Object.keys(gradePresets),
  ...gradeFieldKeys.flatMap((field) => ['asc', 'desc'].map((direction) => [{ field, direction }])),
]

test('displayed averages are independent of the order of the same grades', () => {
  for (const [marks, expected] of [
    // Costs quiz, Linear maps practice, Demand practice and Vectors practice.
    [
      [
        [14, 25],
        [58, 100],
        [58, 100],
        [57, 100],
      ],
      '57.3%',
    ],
    [
      [
        [53, 80],
        [22, 30],
        [20, 30],
      ],
      '68.8%',
    ],
    [[[4.9, 25], ...Array(14).fill([53, 100]), [52, 100]], '50.9%'],
    [[[80.2, 100], ...Array(126).fill([77, 100]), [29, 100]], '76.7%'],
  ]) {
    const rows = marks.map(([points, maxPoints], index) => {
      const g = { points }
      const t = {
        maxPoints,
        title: String(index),
        id: String(index),
        due: new Date(index).toISOString(),
      }
      return { t, g, s: { id: '1', name: 'A' }, value: rawScore(g, t) }
    })
    const values = rows.map((r) => r.value)
    for (const order of orders) {
      const sorted = sortGrades(rows, order, [], []).map((r) => r.value)
      assert.equal(averageGrade(sorted), expected)
      assert.equal(rawMeanGrade(sorted), rawMeanGrade(values))
    }
  }
})

test('individual percentages and averages use the same half-up rule and retain precision', () => {
  assert.equal(score({ points: 51 }, { maxPoints: 80 }), 63.8)
  assert.equal(averageGrade([rawScore({ points: 51 }, { maxPoints: 80 })]), '63.8%')
  assert.equal(meanGrade([63.749999999]), 63.7)
  assert.equal(meanGrade([63.750000001]), 63.8)
  assert.equal(rawMeanGrade([]), null)
  assert.equal(averageGrade([0]), '0.0%')
  const values = Object.freeze([100, 0, 1 / 3])
  assert.equal(rawMeanGrade(values), rawMeanGrade([...values].reverse()))
  assert.equal(meanGrade([70.047, 70.051]), 70)
})

test('student rankings use unrounded means even when both display identically', () => {
  const students = ['A', 'B'].map((id) => ({ id, name: id, courseIds: ['course'] }))
  const tasks = [{ id: 'quiz', courseId: 'course', maxPoints: 100 }]
  const grades = students.map(({ id }, i) => ({
    studentId: id,
    taskId: 'quiz',
    points: 81.02 - i / 100,
  }))
  const rows = rosterRows(
    { students, tasks, grades, completed: {} },
    [],
    { ids: [], match: 'any' },
    '',
    [{ field: 'average', direction: 'asc' }],
  )
  assert.deepEqual(
    rows.map((r) => r.s.id),
    ['B', 'A'],
  )
  assert.deepEqual(
    rows.map((r) => averageGrade(r.values)),
    ['81.0%', '81.0%'],
  )
})

test('exact and adjacent decimal percentages stay on the correct side of the academic target', () => {
  for (let i = 1; i <= 1000; i++) {
    const grade = { points: (7 * i) / 100 }
    const task = { maxPoints: i / 10 }
    assert.equal(rawScore(grade, task), 70)
    assert.equal(gradePercent(grade, task), '70%')
  }
  for (const [points, maxPoints, expected] of [
    [69.99, 100, '<70%'],
    [70.01, 100, '>70%'],
    [69.99999999999999, 100, '<70%'],
    [70.00000000000001, 100, '>70%'],
    [5.809999999999999, 8.3, '<70%'],
    [5.8100000000000005, 8.3, '>70%'],
    [7e-8, 1e-7, '70%'],
    [0, 20, '0%'],
    [51, 80, '63.8%'],
    [8.3, 8.3, '100%'],
  ]) {
    assert.equal(gradePercent({ points }, { maxPoints }), expected)
  }
})

const asc = (field) => ({ field, direction: 'asc' })
const desc = (field) => ({ field, direction: 'desc' })

test('equivalent marks use secondary sorting in Gradebook and Students, without display rounding', () => {
  assert.equal(
    rawScore({ points: 1763.187562507719 }, { maxPoints: 19008.203469228785 }),
    rawScore({ points: 237 }, { maxPoints: 2555 }),
  )
  const students = ['Ava', 'Zoe'].map((name) => ({ id: name, name, courseIds: ['c'] }))
  const tasks = [100, 20].map((maxPoints, i) => ({
    id: String(i),
    title: i ? 'Z Quiz' : 'A Quiz',
    maxPoints,
    courseId: 'c',
  }))
  const grades = [84, 16.8].map((points, i) => ({
    points,
    taskId: tasks[i].id,
    studentId: students[i].id,
  }))
  const data = { grades, students, tasks, completed: {} }
  const rows = () =>
    grades.map((g, i) => ({
      g,
      s: students[i],
      t: tasks[i],
      value: rawScore(g, tasks[i]),
    }))
  const roster = () =>
    rosterRows(data, [], { ids: [], match: 'any' }, '', [asc('average'), desc('name')])
  const sorted = () => sortGrades(rows(), [asc('score'), desc('title')], [], [])
  assert.equal(sorted()[0].t.title, 'Z Quiz')
  assert.equal(roster()[0].s.name, 'Zoe')
  grades[1].points = 16.80000000001
  assert.equal(sorted()[0].t.title, 'A Quiz')
  assert.equal(roster()[0].s.name, 'Ava')
})

test('equivalent decimal histories produce identical risk and allow a secondary signal sort', () => {
  const students = ['Ava', 'Zoe'].map((name, i) => ({ id: name, name, courseIds: [String(i)] }))
  const tasks = students.flatMap(({ id, courseIds }, i) => {
    const base = { courseId: courseIds[0], kind: 'Quiz', maxPoints: i ? 20 : 100 }
    return [
      { ...base, id, due: '2026-01-01T00:00:00Z' },
      { ...base, id: id + '-next', due: '2026-01-08T00:00:00Z' },
    ]
  })
  const grades = [55.4, 11.08].map((points, i) => ({
    studentId: students[i].id,
    taskId: students[i].id,
    points,
  }))
  const estimates = () =>
    calculateRisks({ students, tasks, grades }, Date.parse('2026-01-02T00:00:00Z'))
      .filter((risk) => risk.taskId.endsWith('-next'))
      .map((risk) => ({ risk, who: students.find((s) => s.id === risk.studentId) }))
  const signals = estimates()
  assert.equal(signals[0].risk.probability, signals[1].risk.probability)
  const order = [desc('risk'), desc('student')]
  assert.equal(sortSignals(signals, order, false)[0].who.name, 'Zoe')
  grades[1].points = 11.0800000001
  assert.equal(sortSignals(estimates(), order, false)[0].who.name, 'Ava')
})
