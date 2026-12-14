import {
  kinds,
  isAssigned,
  rawMeanGrade,
  reportedMean,
  roundGrade,
  type Risk,
  type Course,
  type Kind,
} from './types.ts'
import { termLabel } from './course-identity.ts'
import type { CourseSummary } from './course-list.ts'
export type Weights = NonNullable<Course['weights']>
export function weightsValid(value: unknown): value is Weights {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const pairs = Object.entries(value)
  return (
    pairs.every(
      ([k, v]) =>
        kinds.includes(k as Kind) &&
        typeof v === 'number' &&
        v >= 0 &&
        v <= 100 &&
        Math.abs(Math.round(v * 100) - v * 100) < 1e-8,
    ) && pairs.reduce((sum, [, v]) => sum + Math.round(v * 100), 0) === 10000
  )
}
export function courseReport(summary: CourseSummary, risks: Risk[]) {
  const { course, grades, roster, tasks } = summary
  const ids = new Set(roster.map((s) => s.id))
  const marks = new Map<string, number[]>()
  const graded = new Set<string>()
  for (const g of grades) {
    const scores = marks.get(g.taskId) ?? []
    scores.push(g.pct)
    marks.set(g.taskId, scores)
    graded.add(JSON.stringify([g.studentId, g.taskId]))
  }
  const signals = new Map<string, Set<string>>()
  const atRisk = new Set<string>()
  const taskIds = new Set(tasks.map((t) => t.id))
  for (const r of risks) {
    if (
      course.archived ||
      !taskIds.has(r.taskId) ||
      !ids.has(r.studentId) ||
      r.level !== 'High' ||
      graded.has(JSON.stringify([r.studentId, r.taskId])) ||
      summary.closedPairs.has(JSON.stringify([r.studentId, r.taskId]))
    )
      continue
    const set = signals.get(r.taskId) ?? new Set<string>()
    set.add(r.studentId)
    signals.set(r.taskId, set)
    atRisk.add(r.studentId)
  }
  const sections = new Map<Kind, number[]>()
  const assessments = tasks.map((task) => {
    const scores = marks.get(task.id) ?? []
    const group = sections.get(task.kind) ?? []
    for (const score of scores) group.push(score)
    sections.set(task.kind, group)
    return {
      task,
      assigned: roster.filter((s) => isAssigned(s, task)).length,
      graded: scores.length,
      mean: rawMeanGrade(scores),
      high: signals.get(task.id)?.size ?? 0,
    }
  })
  const assigned = assessments.reduce((n, t) => n + t.assigned, 0)
  const breakdown = kinds.map((kind) => {
    const scores = sections.get(kind) ?? []
    return {
      kind,
      weight: course.weights?.[kind] ?? 0,
      mean: rawMeanGrade(scores),
      count: scores.length,
    }
  })
  const weighted = weightedMean(breakdown)
  const high = course.archived ? null : atRisk.size
  return {
    assigned,
    high,
    assessments,
    weighted,
    breakdown,
    coverage: assigned ? (100 * grades.length) / assigned : null,
  }
}
export function weightedMean(groups: { weight: number; mean: number | null }[]) {
  let used = 0,
    total = 0
  for (const g of groups)
    if (g.mean !== null && g.weight > 0) {
      used += g.weight
      total += g.weight * g.mean
    }
  if (!used) return null
  const mean = total / used
  if (Math.abs(mean - 70) > 3 * Number.EPSILON * 70) return mean
  // Around the cutoff, sum deviations from 70 to keep fractional weights
  // from turning an exact 70% into a spurious <70% or >70% label.
  let deviation = 0
  for (const g of groups)
    if (g.mean !== null && g.weight > 0) deviation += g.weight * (g.mean - 70)
  return 70 + deviation / used
}
export function percent(v: number | null) {
  return v === null ? '—' : roundGrade(v).toFixed(1) + '%'
}
export type Cell = string | number | null
export function csvText(rows: Cell[][]) {
  const cell = (v: Cell) => {
    const text = String(v ?? '')
    const escaped =
      typeof v === 'string' && /^[\s\uFEFF]*[=+@\-\t\r\n]/.test(text) ? "'" + text : text
    return '"' + escaped.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
export function download(name: string, rows: Cell[][]) {
  const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[^A-Za-z0-9_-]/g, '-') + '.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export function reportRows(
  s: CourseSummary,
  report: ReturnType<typeof courseReport>,
  group: string,
  details: boolean,
): Cell[][] {
  const c = s.course
  const context = [
    c.code,
    c.name,
    c.section,
    termLabel(c),
    c.archived ? 'Archived' : 'Active',
    group,
  ]
  const row = (
    kind: string,
    assessment: string,
    type: string,
    deadline: string,
    graded: number,
    assigned: number | null,
    avg: number | null,
    high: number | null,
    weight: number | null,
    maxPoints: number | null = null,
    reference = '',
  ): Cell[] => [
    ...context,
    kind,
    assessment,
    type,
    deadline,
    s.roster.length,
    graded,
    assigned,
    assigned ? roundGrade((100 * graded) / assigned) : null,
    reportedMean(avg),
    high,
    weight,
    maxPoints,
    reference,
  ]
  const output = [
    row('Section', '', '', '', s.grades.length, report.assigned, s.mean, report.high, null),
  ]
  if (report.weighted !== null)
    output.push(
      row('Weighted analysis', '', '', '', s.grades.length, null, report.weighted, null, null),
    )
  if (details) {
    for (const item of report.breakdown)
      if (item.count || item.weight)
        output.push(
          row(
            'Category',
            '',
            item.kind,
            '',
            item.count,
            null,
            item.mean,
            null,
            c.weights ? item.weight : null,
          ),
        )
    for (const a of report.assessments)
      output.push(
        row(
          'Assessment',
          a.task.title,
          a.task.kind,
          a.task.due,
          a.graded,
          a.assigned,
          a.mean,
          c.archived ? null : a.high,
          null,
          a.task.maxPoints,
          a.task.id,
        ),
      )
  }
  return output
}
export const reportHeader = [
  'Course code',
  'Course name',
  'Section',
  'Semester',
  'Status',
  'Population',
  'Row type',
  'Assessment',
  'Category',
  'Due (ISO)',
  'Enrolled',
  'Graded',
  'Assigned',
  'Grading coverage (%)',
  'Mean (%)',
  'Students with open high risk',
  'Category weight (%)',
  'Maximum points',
  'Assessment reference',
]
