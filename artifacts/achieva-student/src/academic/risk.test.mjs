import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculateRisks, coefficients, riskBand, riskPercent } from './risk.ts'

// The training examples are synthetic. There are no academic records in this fit.
// Each design cell below aggregates 27 × 27 fictitious score outcomes.
function trainingCells() {
  const offsets = { Other: 0, Quiz: 0, Assignment: 2, Exam: -3, Project: -1, Lab: 1 }
  const cells = []
  for (const [kind, offset] of Object.entries(offsets)) {
    for (let mean = 40; mean <= 100; mean += 5) {
      for (let drop = -15; drop <= 15; drop += 5) {
        for (let load = 0; load <= 3; load++) {
          const center = mean - 0.3 * drop - 1.4 * load + offset
          let below = 0
          for (let a = -13; a <= 13; a++) {
            for (let b = -13; b <= 13; b++) {
              if (center + a + b < 70) below++
            }
          }
          const flags = ['Assignment', 'Exam', 'Project', 'Lab'].map((t) => Number(t === kind))
          cells.push({ x: [1, (70 - mean) / 10, drop / 10, load, ...flags], y: below / 729 })
        }
      }
    }
  }
  return cells
}

// Solve the 8-variable Newton system with partial pivoting.
function solve(matrix, rhs) {
  const a = matrix.map((row, i) => [...row, rhs[i]])
  const n = a.length
  for (let k = 0; k < n; k++) {
    let pivot = k
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(a[i][k]) > Math.abs(a[pivot][k])) pivot = i
    }
    ;[a[k], a[pivot]] = [a[pivot], a[k]]
    const scale = a[k][k]
    assert.ok(Math.abs(scale) > 1e-12)
    for (let j = k; j <= n; j++) a[k][j] /= scale
    for (let i = 0; i < n; i++) {
      if (i === k) continue
      const factor = a[i][k]
      for (let j = k; j <= n; j++) a[i][j] -= factor * a[k][j]
    }
  }
  return a.map((row) => row[n])
}

function fit() {
  const rows = trainingCells()
  const penalty = 0.003 * rows.length
  const beta = Array(8).fill(0)
  for (let iteration = 0; iteration < 40; iteration++) {
    const gradient = beta.map((b, i) => (i ? penalty * b : 0))
    const hessian = beta.map((_, i) => beta.map((_, j) => (i && i === j ? penalty : 0)))
    for (const { x, y } of rows) {
      const logit = x.reduce((z, xi, i) => z + beta[i] * xi, 0)
      const p = 1 / (1 + Math.exp(-logit))
      for (let i = 0; i < beta.length; i++) {
        gradient[i] += (p - y) * x[i]
        for (let j = 0; j < beta.length; j++) hessian[i][j] += p * (1 - p) * x[i] * x[j]
      }
    }
    const change = solve(hessian, gradient)
    for (let j = 0; j < beta.length; j++) beta[j] -= change[j]
    if (change.every((x) => Math.abs(x) < 1e-10)) return beta.map((x) => Number(x.toFixed(9)))
  }
  throw new Error('Logistic regression failed to converge')
}

test('the checked-in parameters reproduce the deterministic regularized logistic fit', () => {
  const { intercept, shortfall, drop, load, kind } = coefficients
  assert.deepEqual(fit(), [
    intercept,
    shortfall,
    drop,
    load,
    kind.Assignment,
    kind.Exam,
    kind.Project,
    kind.Lab,
  ])
  assert.equal(kind.Other, 0)
  assert.equal(kind.Quiz, 0)
})

const now = Date.parse('2026-09-01T12:00:00Z')
const DAY = 86_400_000
const task = (id, day, kind = 'Quiz', courseId = 'A', maxPoints = 100) => ({
  id,
  title: id,
  courseId,
  maxPoints,
  kind,
  due: new Date(now + day * DAY).toISOString(),
})
const student = (id, courseIds = ['A']) => ({ id, courseIds })
const mark = (taskId, points, studentId = 's') => ({ studentId, taskId, points })
const sample = (tasks, grades = [], students = [student('s')]) => ({ students, tasks, grades })
const riskFor = (data, taskId = 'target', timestamp = now) =>
  calculateRisks(data, timestamp).find((r) => r.taskId === taskId && r.studentId === 's')

test('each enrolled task is scored once, including graded tasks and every supported task type', () => {
  const tasks = ['Quiz', 'Assignment', 'Exam', 'Project', 'Lab', 'Other'].map((kind, i) =>
    task(kind, i - 4, kind),
  )
  tasks.push(task('otherCourse', 1, 'Quiz', 'B'))
  const data = sample(
    tasks,
    [mark('Quiz', 78)],
    [student('s'), student('x', ['B']), student('none', [])],
  )
  const results = calculateRisks(data, now)
  assert.equal(results.length, 7)
  assert.equal(results.filter((r) => r.studentId === 's').length, 6)
  assert.deepEqual(
    results.filter((r) => r.studentId === 'x').map((r) => r.taskId),
    ['otherCourse'],
  )
  assert.equal(new Set(results.map((r) => r.taskId)).size, 7)
  assert.ok(results.every((r) => r.probability > 0 && r.probability < 1 && r.reasons.length))
  assert.deepEqual(calculateRisks(sample([]), now), [])
})

test('only assigned tasks can be scored, enter grade history or count as nearby deadlines', () => {
  const cutoff = new Date(now).toISOString()
  const newcomer = { ...student('s', ['A', 'B']), enrolledAt: { A: cutoff, B: cutoff } }
  const prior = { ...task('old', 0), due: new Date(now - 1).toISOString() }
  const second = task('oldB', -1, 'Lab', 'B')
  const atEnrollment = task('start', 0)
  const target = task('target', 1)
  const other = task('other', 2, 'Lab', 'B')
  // Even if an old grade survives a data import it must not affect the forecast.
  const data = sample(
    [prior, second, atEnrollment, target, other],
    [mark('old', 0), mark('oldB', 0), mark('start', 83)],
    [newcomer],
  )
  const expected = sample([atEnrollment, target, other], [mark('start', 83)], [newcomer])
  assert.deepEqual(calculateRisks(data, now), calculateRisks(expected, now))
  assert.deepEqual(
    calculateRisks(data, now).map((r) => r.taskId),
    ['start', 'target', 'other'],
  )
  assert.equal(riskFor(data).priorCount, 1)
  assert.equal(riskFor(data, 'other').priorCount, 0)
  assert.equal(riskFor(data).factors.load, 1)
  assert.ok(riskFor(data).reasons.includes('1 other open task within 72 hours.'))
})

test('enrollment cutoffs apply independently to each course and student, including legacy records', () => {
  const tasks = [
    task('A-past', -1),
    task('B-past', -1, 'Lab', 'B'),
    task('A-future', 1),
    task('B-future', 1, 'Exam', 'B'),
  ]
  const partial = { ...student('s', ['A', 'B']), enrolledAt: { A: new Date(now).toISOString() } }
  const legacy = student('x', ['A', 'B'])
  const data = sample(tasks, [mark('B-past', 60), mark('A-past', 80, 'x')], [partial, legacy])
  const results = calculateRisks(data, now)
  assert.deepEqual(
    results.filter((r) => r.studentId === 's').map((r) => r.taskId),
    ['B-past', 'A-future', 'B-future'],
  )
  assert.equal(riskFor(data, 'B-future').priorCount, 1)
  assert.equal(riskFor(data, 'A-future').priorCount, 0)
  assert.equal(results.filter((r) => r.studentId === 'x').length, 4)
  assert.equal(results.find((r) => r.studentId === 'x' && r.taskId === 'A-future').priorCount, 1)
})

test('a forecast excludes grades on the target, its peers, later deadlines, other courses and other students', () => {
  const tasks = [
    task('prior', -20),
    task('B', -9, 'Exam', 'B'),
    task('same', -4),
    task('target', -4),
    task('later', -1),
  ]
  const data = sample(tasks, [mark('prior', 90)], [student('s', ['A', 'B']), student('x')])
  // Hold workload constant when adding grades for the other assigned tasks.
  data.completed = { s: ['same', 'later', 'B'] }
  const risk = riskFor(data)
  assert.equal(risk.priorCount, 1)
  data.grades.push(
    mark('prior', 0, 'x'),
    mark('B', 0),
    mark('target', 0),
    mark('same', 0),
    mark('later', 0),
  )
  assert.deepEqual(riskFor(data), risk)
  for (const grade of data.grades.slice(1)) grade.points = 100
  assert.deepEqual(riskFor(data), risk)
})

test('future grades enter the predictor only once their deadline has passed', () => {
  const data = sample([task('early', 5), task('target', 10)], [mark('early', 0)])
  const before = riskFor(data)
  assert.equal(before.priorCount, 0)
  assert.equal(before.level, 'Low')
  const after = riskFor(data, 'target', now + 6 * DAY)
  assert.equal(after.priorCount, 1)
  assert.equal(after.level, 'High')
  data.grades = []
  assert.deepEqual(riskFor(data, 'target', now + 6 * DAY), before)
})

test('normalization, grade edits and risk levels agree', () => {
  const data = sample([task('a', -15), task('b', -7), task('target', 1)])
  const probabilities = []
  for (const value of [90, 74, 65, 55]) {
    data.grades = [mark('a', value), mark('b', value)]
    const r = riskFor(data)
    assert.equal(r.level, r.probability >= 0.6 ? 'High' : r.probability >= 0.3 ? 'Moderate' : 'Low')
    const adjusted = (2 * value + 80) / 3
    const expected = 1 / (1 + Math.exp(0.018361293 - (1.555670791 * (70 - adjusted)) / 10))
    assert.ok(Math.abs(r.probability - expected) < 1e-12)
    probabilities.push(r.probability)
  }
  assert.ok(probabilities.every((p, i) => i === 0 || probabilities[i - 1] < p))
  assert.deepEqual(probabilities.map(riskBand), ['Low', 'Low', 'Moderate', 'High'])
  data.tasks[0].maxPoints = 20
  data.grades[0].points = 11
  assert.equal(riskFor(data).probability, probabilities[3])
})

test('recent declines, task kind and competing deadlines each affect estimates', () => {
  const data = sample(
    [task('a', -12), task('b', -7), task('target', 2)],
    [mark('a', 65), mark('b', 85)],
  )
  const rising = riskFor(data)
  data.grades = [mark('a', 85), mark('b', 65)]
  const falling = riskFor(data)
  assert.ok(falling.probability > rising.probability)
  data.tasks[2].kind = 'Exam'
  const exam = riskFor(data)
  assert.ok(exam.probability > falling.probability)
  data.tasks.push(task('extra', 5))
  assert.ok(riskFor(data).probability > exam.probability)
})

test('reordering tied deadlines leaves scores unchanged and the calculation preserves inputs', () => {
  const data = sample(
    [task('a', -18), task('b', -8), task('c', -8), task('target', 1)],
    [mark('a', 72), mark('b', 45), mark('c', 95)],
  )
  const original = structuredClone(data)
  const first = calculateRisks(data, now)
  assert.deepEqual(data, original)
  data.tasks.reverse()
  data.grades.reverse()
  assert.deepEqual(calculateRisks(data, now), first)
})

test('display rounding never moves a probability across an alert threshold', () => {
  for (const [p, band, display] of [
    [0.00999, 'Low', '<1%'],
    [0.01, 'Low', '1%'],
    [0.29999, 'Low', '<30%'],
    [0.3, 'Moderate', '30%'],
    [0.59999, 'Moderate', '<60%'],
    [0.6, 'High', '60%'],
    [0.99, 'High', '99%'],
    [0.99001, 'High', '>99%'],
  ]) {
    assert.equal(riskBand(p), band)
    assert.equal(riskPercent(p), display)
  }
})

test('one assumed score at 80 stabilizes sparse histories and a single deadline has no trend', () => {
  const data = sample([task('a', -1, 'Lab', 'A', 20), task('b', -1), task('target', 2)])
  const empty = riskFor(data)
  assert.equal(empty.factors.adjusted, 80)
  assert.equal(empty.priorCount, 0)
  data.grades = [mark('a', 16.9)]
  const one = riskFor(data)
  assert.equal(one.factors.adjusted, (80 + 84.5) / 2)
  assert.equal(one.factors.decline, 0)
  data.grades.push(mark('b', 55.5))
  const tie = riskFor(data)
  assert.equal(tie.factors.adjusted, (80 + 84.5 + 55.5) / 3)
  assert.equal(tie.factors.older, 0)
  assert.equal(tie.factors.decline, 0)
})

test('only other open work in the inclusive 72 hour window counts, capped at three', () => {
  const data = sample(
    [task('target', 0), task('earlier', -3), task('later', 3, 'Lab', 'B')],
    [],
    [student('s', ['A', 'B'])],
  )
  assert.equal(riskFor(data).factors.load, 2)
  data.tasks.push(task('outside', 3 + 1 / DAY), task('before', -3 - 1 / DAY))
  assert.equal(riskFor(data).factors.load, 2)
  data.tasks.push(task('same', 0), task('another', 1))
  assert.equal(riskFor(data).factors.load, 3)
  data.completed = { s: ['earlier', 'later'] }
  assert.equal(riskFor(data).factors.load, 2)
  data.grades = [mark('same', 0)]
  assert.equal(riskFor(data).factors.load, 1)
  const open = riskFor(data)
  data.grades.push(mark('target', 100))
  assert.deepEqual(riskFor(data), open)
})

test('raising one earlier score cannot increase risk, even with many tied latest grades', () => {
  const peers = Array.from({ length: 20 }, (_, i) => task('t' + i, -1))
  const data = sample(
    [task('old', -5), ...peers, task('target', 1)],
    [mark('old', 66), ...peers.map(({ id }) => mark(id, 66))],
  )
  const before = riskFor(data)
  data.grades[0].points = 81
  const raised = riskFor(data)
  assert.equal(raised.factors.gap, 15)
  assert.equal(raised.factors.decline, 15 / 22)
  assert.ok(raised.probability < before.probability)
  data.grades[0].points = 100
  const capped = riskFor(data)
  assert.equal(capped.factors.decline, raised.factors.decline)
  assert.ok(capped.probability < raised.probability)
  data.grades[1].points = 100
  assert.ok(riskFor(data).probability < capped.probability)
  for (const grade of data.grades) grade.points = 0
  const floor = riskFor(data)
  assert.equal(floor.factors.effective, 40)
  assert.equal(floor.factors.bounded, true)
  assert.ok(floor.probability > 0.99 && floor.probability < 1)
  data.grades[0].points = 15
  assert.equal(riskFor(data).probability, floor.probability)
})

test('shortfalls are limited with sparse histories and the guard relaxes after each score', () => {
  const data = sample([task('target', 1)])
  for (const [n, floor] of [
    [1, 60],
    [2, 50],
    [3, 40],
    [4, 40],
  ]) {
    data.tasks.push(task('grade' + n, -n))
    data.grades.push(mark('grade' + n, 0))
    const r = riskFor(data)
    assert.equal(r.factors.effective, floor)
    assert.equal(r.factors.bounded, true)
    assert.ok(
      Math.abs(
        r.probability - 1 / (1 + Math.exp(0.018361293 - (1.555670791 * (70 - floor)) / 10)),
      ) < 1e-12,
    )
  }
})

test('study plans, study goals and reminders never replace actual task completion', () => {
  const data = sample(
    [task('target', 0), task('near', 3, 'Lab', 'B')],
    [],
    [student('s', ['A', 'B'])],
  )
  const base = calculateRisks(data, now)
  data.plans = [0, 1, 2].map((index) => ({
    id: 'session-' + index,
    seriesId: 'series-1',
    studentId: 's',
    courseId: 'B',
    taskId: 'near',
    title: 'Review',
    start: new Date(now + index * DAY).toISOString(),
    minutes: 45,
    done: false,
  }))
  data.preferences = { 's:target': '20' }
  data.reminders = [
    {
      id: 'plan-session-0',
      studentId: 's',
      courseId: 'B',
      taskId: 'near',
      title: 'Start reviewing',
      at: data.plans[0].start,
      read: false,
    },
  ]
  assert.deepEqual(calculateRisks(data, now), base)
  data.plans[0].done = true
  data.reminders[0].read = true
  data.plans[1].minutes = 1440
  data.plans.pop()
  assert.deepEqual(calculateRisks(data, now), base)
  data.completed = { s: ['near'] }
  const finished = riskFor(data)
  assert.equal(finished.factors.load, 0)
  assert.ok(Math.abs(base[0].factors.logit - finished.factors.logit - coefficients.load) < 1e-12)
  data.completed.s = []
  assert.deepEqual(calculateRisks(data, now), base)
  data.grades = [mark('near', 50)]
  assert.deepEqual(riskFor(data), finished)
})
