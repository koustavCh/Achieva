import { isAssigned, type Data, type Kind, type Risk, type Task } from './types.ts'

export const MODEL_INFO =
  'This illustrative logistic regression estimates the chance of scoring below 70% on a task. It uses earlier course grades, recent changes, task type and nearby deadlines. It was fitted to synthetic examples and has not been validated on student outcomes.'

// Offline ridge-logistic fit. Run `node --test risk.test.mjs` to refit and verify.
// The predictor uses no personal identifiers, other students' grades or global outcomes.
export const coefficients = {
  intercept: -0.026614706,
  shortfall: 1.589196267,
  drop: 0.478084938,
  load: 0.237321839,
  kind: {
    Other: 0,
    Quiz: -0.006936641,
    Assignment: -0.309911336,
    Exam: 0.447944764,
    Project: 0.14470111,
    Lab: -0.158447481,
  } satisfies Record<Kind, number>,
} as const

const THREE_DAYS = 3 * 24 * 60 * 60 * 1000
const EMPTY = { n: 0, sum: 0, lastSum: 0, lastN: 0, lastTime: 0 }
type History = typeof EMPTY
const clip = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function estimate(studentId: string, task: Task, history: History, nearby: number): Risk {
  const { n, sum, lastSum, lastN } = history
  // Half an observation at 80% gently shrinks sparse histories toward the demo baseline.
  const mean = (sum + 0.5 * 80) / (n + 0.5)
  // Use whole deadline groups so two grades due together cannot change the trend by reordering.
  const drop = n > lastN ? (sum - lastSum) / (n - lastN) - lastSum / lastN : 0
  const b = coefficients
  const logit =
    b.intercept +
    b.shortfall * ((70 - mean) / 10) +
    b.drop * (clip(drop, -15, 15) / 10) +
    b.load * Math.min(3, nearby) +
    b.kind[task.kind]
  // Match levels, alerts and displayed percentages, and never imply certainty.
  const probability = clip(Math.round(100 / (1 + Math.exp(-logit))), 1, 99) / 100
  const level = probability >= 0.6 ? 'High' : probability >= 0.3 ? 'Moderate' : 'Low'
  const reasons = [
    n
      ? `${Math.round(sum / n)}% average across ${n} earlier course grade${n === 1 ? '' : 's'}`
      : 'No earlier course grades. Using the 80% example baseline.',
  ]
  if (n > lastN) {
    const gap = Math.round(Math.abs(drop))
    reasons.push(
      gap
        ? `Latest result ${gap} point${gap === 1 ? '' : 's'} ${drop > 0 ? 'below' : 'above'} the earlier average`
        : 'Latest result is close to the earlier average',
    )
  }
  reasons.push(`${nearby || 'No'} other deadline${nearby === 1 ? '' : 's'} within three days`)
  reasons.push(`Task type · ${task.kind}`)
  return { studentId, taskId: task.id, probability, level, reasons, priorCount: n }
}

/**
 * Score each assigned task, including past tasks due during the student's enrollment.
 * History for task T includes only graded work in its own course due strictly before T
 * and no later than now. Deadline density uses only the schedule, never other outcomes.
 */
export function calculateRisks(data: Data, now = Date.now()): Risk[] {
  const timeline = data.tasks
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
    // Apply enrollment cutoffs once for prediction targets, grade history and competing deadlines.
    const schedule = timeline.filter(({ task }) => isAssigned(student, task))
    const grades = gradeBook.get(student.id)
    const history = new Map<string, History>()
    let left = 0,
      right = 0,
      graded = 0
    for (const { task, date } of schedule) {
      // Sliding window of nearby deadlines across this student's enrolled courses.
      while (left < schedule.length && schedule[left].date < date - THREE_DAYS) left++
      while (right < schedule.length && schedule[right].date <= date + THREE_DAYS) right++
      while (
        graded < schedule.length &&
        schedule[graded].date < date &&
        schedule[graded].date <= now
      ) {
        const { task: past, date: when } = schedule[graded++]
        const points = grades?.get(past.id)
        if (points === undefined || !Number.isFinite(points) || !(past.maxPoints > 0)) continue
        const pct = clip((100 * points) / past.maxPoints, 0, 100)
        const h = history.get(past.courseId) ?? { ...EMPTY }
        if (when !== h.lastTime) {
          h.lastTime = when
          h.lastSum = 0
          h.lastN = 0
        }
        h.n++
        h.sum += pct
        h.lastN++
        h.lastSum += pct
        history.set(past.courseId, h)
      }
      risks.push(
        estimate(
          student.id,
          task,
          history.get(task.courseId) ?? EMPTY,
          Math.max(0, right - left - 1),
        ),
      )
    }
  }
  return risks
}
