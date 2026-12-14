import { kinds, rawMeanGrade, reportedMean, type Kind, type Task } from './types.ts'

export const trendStyles = {
  Quiz: { label: 'Quizzes', color: '#405ff2' },
  Assignment: { label: 'Assignments', color: '#169c8f' },
  Exam: { label: 'Exams', color: '#b74466' },
  Project: { label: 'Projects', color: '#8550cd' },
  Lab: { label: 'Labs', color: '#b66b0c' },
  Other: { label: 'Other', color: '#52647e' },
} as const satisfies Record<Kind, { label: string; color: string }>

type Point = { name: string } & Record<(typeof trendStyles)[Kind]['label'], number | null>
type Mark = { task: Pick<Task, 'due' | 'kind'>; pct: number }

// A week contains seven local dates, including the final day. Advance dates
// rather than milliseconds so the buckets also cover clock changes.
export function gradeTrends(grades: Mark[], weeks: number, now: number) {
  const end = new Date(now)
  end.setHours(0, 0, 0, 0)
  end.setDate(end.getDate() + 1)
  const dated = grades.map(({ task, pct }) => ({ at: Date.parse(task.due), kind: task.kind, pct }))
  return Array.from({ length: weeks }, (_, i): Point => {
    const next = new Date(end)
    next.setDate(next.getDate() - 7 * (weeks - i - 1))
    const first = new Date(next)
    first.setDate(next.getDate() - 7)
    const last = new Date(next)
    last.setDate(last.getDate() - 1)
    const current = new Map<Kind, number[]>()
    for (const { at, kind, pct } of dated) {
      if (at >= +first && at < +next) {
        if (!current.has(kind)) current.set(kind, [])
        current.get(kind)!.push(pct)
      }
    }
    const point = {
      name: last.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    } as Point
    for (const kind of kinds)
      point[trendStyles[kind].label] = reportedMean(rawMeanGrade(current.get(kind) ?? []))
    return point
  })
}
