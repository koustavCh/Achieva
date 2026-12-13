import assert from 'node:assert/strict'
import test from 'node:test'
import { gradeTrends, trendStyles } from './grade-trends.ts'
import { kinds } from './types.ts'

const local = (day, hour = 12) => new Date(2026, 2, day, hour).getTime()
const result = (kind, pct, at) => ({ task: { kind, due: new Date(at).toISOString() }, pct })

test('all six kinds are independent, zero scores are recorded and missing weeks are gaps', () => {
  assert.deepEqual(Object.keys(trendStyles).sort(), [...kinds].sort())
  const grades = kinds.flatMap((kind, index) => [
    result(kind, 10 * index, local(8)),
    result(kind, 20 * index, local(9)),
  ])
  for (const weeks of [4, 6, 8, 12]) {
    const series = gradeTrends(grades, weeks, local(10))
    assert.equal(series.length, weeks)
    assert.deepEqual(series.at(-1), {
      name: 'Mar 10',
      Quizzes: 0,
      Assignments: 15,
      Exams: 30,
      Projects: 45,
      Labs: 60,
      Other: 75,
    })
    for (const point of series.slice(0, -1)) {
      for (const kind of kinds) assert.equal(point[trendStyles[kind].label], null)
    }
  }
})

test('weekly bins include the ending day and respect local midnight across clock changes', () => {
  const at = local(10)
  const series = gradeTrends(
    [
      result('Lab', 78, local(4, 0) - 1),
      result('Lab', 79, local(4, 0)),
      result('Lab', 80, local(11, 0) - 1),
      result('Lab', 100, local(11, 0)),
      result('Exam', 40, local(-17, 0) - 1),
    ],
    4,
    at,
  )
  assert.deepEqual(
    series.map((week) => week.Labs),
    [null, null, 78, 79.5],
  )
  assert.ok(series.every((week) => week.Exams === null))
})
