import test from 'node:test'
import assert from 'node:assert/strict'
import { averageGrade, meanLabel } from './types.ts'
import { courseSummary } from './course-list.ts'
import { courseReport, csvText, reportHeader, reportRows, weightedMean } from './course-report.ts'
import { recentResults } from './course-results.ts'
import { unrestricted } from './course-scope.ts'
import { gradeTrends } from './grade-trends.ts'
import { calculateRisks } from './risk.ts'

const student = { id: 's', courseIds: ['c'] }
const course = {
  id: 'c',
  code: 'CS 301',
  name: 'Algorithms',
  weights: { Quiz: 25, Lab: 75 },
}
const now = Date.UTC(2026, 11, 13, 12)
function records(scores) {
  const tasks = ['Quiz', 'Lab', 'Exam'].map((kind, i) => ({
    id: kind,
    courseId: course.id,
    kind,
    maxPoints: 100,
    due: new Date(now + (i - 1) * 86400000).toISOString(),
  }))
  const grades = scores.map((points, i) => ({
    taskId: tasks[i].id,
    studentId: student.id,
    points,
  }))
  return { students: [student], tasks, grades, completed: {} }
}

test('both profiles distinguish averages below, at and above 70% in courses and trends', () => {
  for (const [points, label, personal] of [
    [69.99, '69.99%', '<70%'],
    [69.9999, '<70%', '<70%'],
    [70, '70.0%', '70%'],
    [70.0001, '>70%', '>70%'],
    [70.01, '70.01%', '>70%'],
  ]) {
    const data = records([points, points])
    for (const learner of [student, undefined]) {
      const summary = courseSummary(data, course, unrestricted, learner)
      assert.equal(summary.avg, label)
      assert(Math.abs(summary.mean - points) < 1e-12)
      for (const mark of recentResults(summary, !!learner)) {
        assert.equal(mark.value, learner ? personal : label)
        assert.equal(mark.width, summary.mean)
      }
      const marks = summary.grades.map((g, i) => ({
        task: data.tasks[i],
        pct: g.pct,
      }))
      const week = gradeTrends(marks, 4, now).at(-1)
      assert.deepEqual([week.Quizzes, week.Labs, week.Exams], [points, points, null])
    }
  }
  assert.equal(averageGrade([]), '—')
  assert.equal(averageGrade([80, 81.1]), '80.6%')
})

test('section and weighted reports use raw grades and export numeric means near 70%', () => {
  for (const [quiz, lab, weighted, label] of [
    [70.02, 69.98, 69.99, '69.99%'],
    [69.98, 70.02, 70.01, '70.01%'],
    [70.0002, 69.9998, 69.9999, '<70%'],
    [69.9998, 70.0002, 70.0001, '>70%'],
  ]) {
    const summary = courseSummary(records([quiz, lab]), course, unrestricted)
    const report = courseReport(summary, [])
    assert.equal(summary.avg, '70.0%')
    assert.equal(meanLabel(report.weighted), label)
    assert(Math.abs(report.weighted - weighted) < 1e-12)
    const rows = reportRows(summary, report, 'Full roster', true)
    const means = rows.map((row) => row[reportHeader.indexOf('Mean (%)')])
    assert.deepEqual(means, [70, weighted, quiz, lab, quiz, lab, null])
    assert(csvText(rows).includes('"' + weighted + '"'))
  }
})

test('fractional weights do not move an exact 70% mean across the target', () => {
  for (const weight of [0.01, 0.08, 33.33, 83.25]) {
    const result = weightedMean([
      { mean: 70, weight },
      { mean: 70, weight: 100 - weight },
    ])
    assert.equal(result, 70)
  }
})

test('risk explanations preserve grade precision without rounding model inputs', () => {
  const risk = (marks) => calculateRisks(records(marks), now).find((r) => r.taskId === 'Exam')
  const trend = risk([69.99, 70.01])
  assert.match(trend.reasons[0], /^70% average across 2 earlier course grades/)
  assert.equal(
    trend.reasons[1],
    'The latest deadline group averaged 70.01%. The earlier average was 69.99%.',
  )
  assert(Math.abs(trend.factors.gap + 0.02) < 1e-12)
  const below = risk([69.9999])
  const above = risk([70.0001])
  assert.match(below.reasons[0], /^<70% average/)
  assert.match(above.reasons[0], /^>70% average/)
  assert(below.probability > above.probability)
  assert.match(risk([59.98]).reasons[0], /Adjusted average 69\.99%\./)
  assert.match(risk([60.02]).reasons[0], /Adjusted average 70\.01%\./)
})
