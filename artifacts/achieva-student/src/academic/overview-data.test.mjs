import test from 'node:test'
import assert from 'node:assert/strict'
import { percentShares, upcomingTasks } from './overview-data.ts'
import { averageGrade, meanGrade, rawScore } from './types.ts'

test('risk shares total 100 percent in tenths, even for ties and repeating fractions', () => {
  assert.deepEqual(percentShares([10, 4, 2]), [62.5, 25, 12.5])
  assert.deepEqual(percentShares([10, 2, 4]), [62.5, 12.5, 25])
  assert.deepEqual(percentShares([0, 0, 0]), [0, 0, 0])
  for (let n = 1; n < 100; n++) {
    for (let i = 0; i <= n; i++) {
      const shares = percentShares([i, Math.floor((n - i) / 2), Math.ceil((n - i) / 2)])
      assert.equal(
        shares.reduce((s, p) => s + Math.round(10 * p), 0),
        1000,
      )
    }
  }
})
test('upcoming list excludes past deadlines, orders by time and honors individual completion', () => {
  const now = Date.parse('2026-12-11T15:00:00Z')
  const tasks = [8, 1, -1, 0].map((h) => ({
    id: String(h),
    title: String(h),
    due: new Date(now + h * 3600000).toISOString(),
  }))
  assert.deepEqual(
    upcomingTasks(tasks, now).map((t) => t.id),
    ['0', '1', '8'],
  )
  assert.deepEqual(
    upcomingTasks(tasks, now, new Set(['-1', '8'])).map((t) => t.id),
    ['8'],
  )
  assert.deepEqual(upcomingTasks(tasks, now, new Set()), [])
  assert.deepEqual(
    tasks.map((t) => t.id),
    ['8', '1', '-1', '0'],
  )
})
test('averages retain score precision until final display', () => {
  const results = [
    rawScore({ points: 1 }, { maxPoints: 3 }),
    rawScore({ points: 80 }, { maxPoints: 100 }),
  ]
  assert.equal(averageGrade(results), '56.7%')
  assert.equal(meanGrade(results), 56.7)
  assert.equal(averageGrade([]), '—')
  assert.equal(averageGrade([0]), '0.0%')
  assert.equal(averageGrade([80, 80.5]), '80.3%')
})
