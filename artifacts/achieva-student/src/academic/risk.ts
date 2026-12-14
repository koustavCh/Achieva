import {
  isAssigned,
  meanLabel,
  rawScore,
  roundGrade,
  type Data,
  type Kind,
  type Risk,
  type Task,
} from './types.ts'

function averageText(value: number) {
  return meanLabel(value).replace(/\.0%$/, '%')
}

export const MODEL_INFO =
  'This logistic regression estimates the chance of scoring below 70% on a single task. It uses earlier grades in that course, recent changes, task type and nearby open work. It was fitted to synthetic examples and has not been validated on real student outcomes.'

// Reproducible offline ridge fit. Quiz and Other have the same synthetic offset.
export const coefficients = {
  intercept: -0.018361293,
  shortfall: 1.555670791,
  drop: 0.459380973,
  load: 0.228931741,
  kind: {
    Other: 0,
    Quiz: 0,
    Assignment: -0.274380227,
    Exam: 0.391979759,
    Project: 0.125400898,
    Lab: -0.141179015,
  } satisfies Record<Kind, number>,
} as const
export const modelVersion = 'v7'
const THREE_DAYS = 72 * 60 * 60 * 1000
const priorWeight = 1
const priorMean = 80
const EMPTY = { n: 0, sum: 0, error: 0, earlierSum: 0, lastSum: 0, lastError: 0, lastN: 0, lastTime: 0 }
type History = typeof EMPTY
const clip = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

// Keep both the full course sum and the latest deadline group compensated.
function record(h: History, when: number, pct: number) {
  if (when !== h.lastTime) {
    // Save the explanatory subtotal before adding the new group. Subtracting
    // a large group later can move an exact 70% across the display boundary.
    h.earlierSum = h.sum
    h.lastTime = when
    h.lastN = 0
    h.lastSum = h.lastError = 0
  }
  const value = pct - h.error,
    last = pct - h.lastError
  const sum = h.sum + value,
    lastSum = h.lastSum + last
  h.error = sum - h.sum - value
  h.lastError = lastSum - h.lastSum - last
  h.sum = sum
  h.lastSum = lastSum
  h.n++
  h.lastN++
}

export function riskBand(p: number): Risk['level'] {
  return p >= 0.6 ? 'High' : p >= 0.3 ? 'Moderate' : 'Low'
}

// Classify and sort at full precision. Keep formatted values on the correct side
// of each cutoff even when rounding would put a non-event into a higher band.
export function riskPercent(p: number) {
  if (p < 0.01) return '<1%'
  if (p > 0.99) return '>99%'
  const shown = roundGrade(100 * p)
  for (const boundary of [30, 60])
    if (p < boundary / 100 && shown >= boundary) return '<' + boundary + '%'
  return shown + '%'
}

function estimate(studentId: string, task: Task, h: History, nearby: number): Risk {
  const { n, sum, lastSum, lastN } = h
  const older = n - lastN
  const adjusted = (sum + priorWeight * priorMean) / (n + priorWeight)
  const gap = older ? (sum - lastSum) / older - lastSum / lastN : 0
  // Each earlier grade can only reduce risk when raised. The trend's derivative
  // is bounded by drop/(n+1), below the shortfall effect even for large ties.
  const decline = (clip(gap, -15, 15) * older) / (n + priorWeight)
  const b = coefficients
  const combined = adjusted - (b.drop * decline) / b.shortfall
  // Apply the bound AFTER combining the terms to preserve monotonicity.
  // Allow one 10-point shortfall unit per actual grade, up to the fit boundary.
  const floor = Math.max(40, 70 - 10 * n)
  const effective = clip(combined, floor, 100)
  const load = Math.min(3, nearby)
  const gradeTerm = (b.shortfall * (70 - effective)) / 10
  const loadTerm = b.load * load
  const kindTerm = b.kind[task.kind]
  const logit = b.intercept + gradeTerm + loadTerm + kindTerm
  const probability = 1 / (1 + Math.exp(-logit))
  const reasons = [
    n
      ? averageText(sum / n) +
        ' average across ' +
        n +
        ' earlier course grade' +
        (n === 1 ? '' : 's') +
        '. Adjusted average ' +
        averageText(adjusted) +
        '.'
      : 'No earlier course grades. The starting average is 80%.',
    older
      ? 'The latest deadline group averaged ' +
        averageText(lastSum / lastN) +
        '. The earlier average was ' +
        averageText(h.earlierSum / older) +
        '.'
      : 'Trend starts after two different graded deadlines.',
    (nearby || 'No') +
      ' other open ' +
      (nearby === 1 ? 'task' : 'tasks') +
      ' within 72 hours' +
      (nearby > 3 ? ' (three counted)' : '') +
      '.',
    'Task type · ' + task.kind,
  ]
  return {
    studentId,
    taskId: task.id,
    probability,
    level: riskBand(probability),
    priorCount: n,
    reasons,
    factors: {
      adjusted,
      older,
      gap,
      decline,
      effective,
      floor,
      bounded: combined !== effective,
      load,
      gradeTerm,
      loadTerm,
      kindTerm,
      logit,
    },
  }
}

/** Course grades use only earlier eligible deadlines. The workload window
 * includes other open assigned tasks across courses, never the target itself. */
export function calculateRisks(
  data: Data,
  now = Date.now(),
  highSince?: Map<Risk, number>,
): Risk[] {
  // Archived sections retain grades, but their deadlines cannot create
  // new signals or increase the workload estimate for active sections.
  const archived = new Set((data.courses ?? []).filter((c) => c.archived).map((c) => c.id))
  const timeline = data.tasks
    .filter((task) => !archived.has(task.courseId))
    .map((task) => ({ task, date: Date.parse(task.due) }))
    .sort((a, b) => a.date - b.date || (a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0))
  const gradeBook = new Map<string, Map<string, number>>()
  for (const { studentId, taskId, points } of data.grades) {
    let marks = gradeBook.get(studentId)
    if (!marks) gradeBook.set(studentId, (marks = new Map()))
    marks.set(taskId, points)
  }
  const risks: Risk[] = []
  for (const student of data.students) {
    const grades = gradeBook.get(student.id)
    const done = new Set(data.completed?.[student.id] ?? [])
    const schedule = timeline
      .filter(({ task }) => isAssigned(student, task))
      .map((t) => ({ ...t, open: Number(!grades?.has(t.task.id) && !done.has(t.task.id)) }))
    const history = new Map<string, History>()
    // Only the server requests the start of each uninterrupted High run.
    // Group simultaneous grades before evaluating them. Memoize each
    // course, task type and load combination across later target tasks.
    const deadlines = new Map<string, History[]>()
    const starts = new Map<string, { count: number; since?: number }>()
    let left = 0,
      right = 0,
      graded = 0,
      openCount = 0
    for (const { task, date, open } of schedule) {
      while (right < schedule.length && schedule[right].date <= date + THREE_DAYS)
        openCount += schedule[right++].open
      while (left < schedule.length && schedule[left].date < date - THREE_DAYS)
        openCount -= schedule[left++].open
      while (
        graded < schedule.length &&
        schedule[graded].date < date &&
        schedule[graded].date <= now
      ) {
        const { task: past, date: when } = schedule[graded++]
        const points = grades?.get(past.id)
        if (points === undefined || !Number.isFinite(points) || !(past.maxPoints > 0)) continue
        const h = history.get(past.courseId) ?? { ...EMPTY }
        record(h, when, clip(rawScore({ points }, past), 0, 100))
        history.set(past.courseId, h)
        if (highSince) {
          const groups = deadlines.get(past.courseId) ?? []
          if (groups.at(-1)?.lastTime === when) groups.pop()
          groups.push({ ...h })
          deadlines.set(past.courseId, groups)
        }
      }
      const risk = estimate(student.id, task, history.get(task.courseId) ?? EMPTY, openCount - open)
      risks.push(risk)
      if (highSince && risk.level === 'High' && open) {
        const groups = deadlines.get(task.courseId) ?? []
        const load = risk.factors.load
        const key = JSON.stringify([task.courseId, task.kind, load])
        const run = starts.get(key) ?? { count: 0, since: undefined }
        while (run.count < groups.length) {
          const prev = groups[run.count++]
          if (estimate(student.id, task, prev, load).level === 'High') run.since ??= prev.lastTime
          else run.since = undefined
        }
        starts.set(key, run)
        if (run.since !== undefined) highSince.set(risk, run.since)
      }
    }
  }
  return risks
}
