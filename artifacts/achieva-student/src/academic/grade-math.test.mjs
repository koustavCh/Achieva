import { test } from 'node:test'
import assert from 'node:assert/strict'
import { averageGrade, meanGrade, rawMeanGrade, rawScore, score } from './types.ts'
import { gradeFieldKeys, gradePresets, sortGrades } from './grade-sort.ts'
import { rosterRows } from './roster.ts'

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
