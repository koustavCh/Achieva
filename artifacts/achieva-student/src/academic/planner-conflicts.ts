import { meetingsForDay } from './class-meetings.ts'
import { localInput, isAssigned, type Data, type Student, type Plan } from './types.ts'
export type Issue = {
  at: number
  kind: 'Class' | 'Study plan' | 'Deadline' | 'Series'
  detail: string
}
export function scheduleIssues(
  data: Data,
  student: Student,
  starts: Date[],
  minutes: number,
  replace: Plan[],
  linked?: string,
) {
  const skip = new Set(replace.map((p) => p.id))
  const courses = data.courses.filter((c) => student.courseIds.includes(c.id) && !c.archived)
  const codes = new Map(courses.map((c) => [c.id, c.code]))
  const assigned = data.tasks.filter((t) => codes.has(t.courseId) && isAssigned(student, t))
  const tasks = new Map(assigned.map((t) => [t.id, t]))
  const closed = new Set([
    ...(data.completed[student.id] ?? []),
    ...data.grades.filter((g) => g.studentId === student.id).map((g) => g.taskId),
  ])
  const planned = data.plans.filter(
    (p) =>
      p.studentId === student.id &&
      !skip.has(p.id) &&
      !p.done &&
      codes.has(p.courseId) &&
      (!p.taskId || tasks.has(p.taskId)),
  )
  const issues: Issue[] = []
  const meetingCache = new Map<string, ReturnType<typeof meetingsForDay>>()
  let previousEnd = -Infinity
  for (const date of [...starts].sort((a, b) => +a - +b)) {
    const start = +date,
      end = start + minutes * 60000
    if (start < previousEnd)
      issues.push({ at: start, kind: 'Series', detail: 'Overlaps another occurrence' })
    previousEnd = end
    for (const p of planned) {
      const at = Date.parse(p.start)
      if (start < at + p.minutes * 60000 && at < end)
        issues.push({ at, kind: 'Study plan', detail: codes.get(p.courseId) + ' · ' + p.title })
    }
    const day = new Date(date)
    day.setHours(0, 0, 0, 0)
    while (+day < end) {
      const key = localInput(day).slice(0, 10)
      if (!meetingCache.has(key)) meetingCache.set(key, meetingsForDay(courses, day))
      for (const m of meetingCache.get(key)!)
        if (start < m.finish && m.start < end)
          issues.push({ at: m.start, kind: 'Class', detail: m.title })
      // Start the next day at midnight even if today's first hour was skipped.
      day.setHours(24, 0, 0, 0)
    }
    for (const t of assigned) {
      const due = Date.parse(t.due)
      if (t.id !== linked && !closed.has(t.id) && start <= due && due < end)
        issues.push({ at: due, kind: 'Deadline', detail: codes.get(t.courseId) + ' · ' + t.title })
    }
  }
  return issues.sort((a, b) => a.at - b.at)
}
