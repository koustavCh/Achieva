import type { Course, Grade, Risk, Student, Task } from './types.ts'

export const gradeFields = {
  status: ['Grading status', 'Graded first', 'Ungraded first'],
  due: ['Due date', 'Earliest first', 'Latest first'],
  student: ['Student name', 'A–Z', 'Z–A'],
  course: ['Course code', 'A–Z', 'Z–A'],
  kind: ['Task type', 'A–Z', 'Z–A'],
  title: ['Task title', 'A–Z', 'Z–A'],
  score: ['Score (%)', 'Lowest first', 'Highest first'],
  risk: ['Risk probability', 'Lowest first', 'Highest first'],
} as const
export type GradeField = keyof typeof gradeFields
export type GradeLevel = { field: GradeField; direction: 'asc' | 'desc' }
export const gradeFieldKeys = Object.keys(gradeFields) as GradeField[]

export const gradePresets = {
  recorded: 'Graded first',
  recent: 'Latest due',
  first: 'Earliest due',
  student: 'Student A–Z',
  low: 'Lowest score',
  high: 'Highest score',
} as const
export type GradeOrder = keyof typeof gradePresets | GradeLevel[]

// The quick options retain their original tie breakers. Equal scores and
// ungraded rows keep the incoming order (latest due, then roster order).
const student: GradeLevel = { field: 'student', direction: 'asc' }
const latest: GradeLevel = { field: 'due', direction: 'desc' }
const quickLevels: Record<keyof typeof gradePresets, GradeLevel[]> = {
  recorded: [{ field: 'status', direction: 'asc' }, latest, student],
  recent: [latest, student],
  first: [{ field: 'due', direction: 'asc' }, student],
  student: [student, latest],
  low: [{ field: 'score', direction: 'asc' }],
  high: [{ field: 'score', direction: 'desc' }],
}
export function gradeLevels(order: GradeOrder) {
  return Array.isArray(order) ? order : quickLevels[order]
}

export function parseGradeOrder(value: unknown): GradeOrder {
  if (typeof value === 'string' && Object.hasOwn(gradePresets, value))
    return value as keyof typeof gradePresets
  if (!Array.isArray(value) || !value.length || value.length > gradeFieldKeys.length)
    return 'recorded'
  const levels: GradeLevel[] = []
  for (const level of value) {
    if (
      !gradeFieldKeys.includes(level?.field) ||
      (level.direction !== 'asc' && level.direction !== 'desc') ||
      levels.some(({ field }) => field === level.field)
    )
      return 'recorded'
    levels.push({ field: level.field, direction: level.direction })
  }
  return levels
}

type GradeRow = { s: Student; t: Task; g?: Grade; key: string; value: number | null }
const labels = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortGrades<T extends GradeRow>(
  rows: T[],
  order: GradeOrder,
  courses: Course[],
  risks: Risk[],
): T[] {
  const levels = gradeLevels(order)
  const codes = new Map(courses.map((c) => [c.id, c.code]))
  const estimates = new Map<string, Map<string, number>>()
  if (levels.some(({ field }) => field === 'risk')) {
    for (const { studentId, taskId, probability } of risks) {
      let byTask = estimates.get(studentId)
      if (!byTask) estimates.set(studentId, (byTask = new Map()))
      byTask.set(taskId, probability)
    }
  }
  function key({ s, t, g, value }: GradeRow, field: GradeField) {
    switch (field) {
      case 'status':
        return Number(!g)
      case 'due':
        return Date.parse(t.due)
      case 'student':
        return s.name
      case 'course':
        return codes.get(t.courseId) ?? t.courseId
      case 'kind':
        return t.kind
      case 'title':
        return t.title
      case 'score':
        return value
      case 'risk':
        return estimates.get(s.id)?.get(t.id) ?? null
    }
  }
  return [...rows].sort((a, b) => {
    for (const { field, direction } of levels) {
      const x = key(a, field)
      const y = key(b, field)
      if (x === y) continue
      // A missing score or estimate always sorts last in its group.
      if (x === null) return 1
      if (y === null) return -1
      const diff =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : field === 'student'
            ? String(x).localeCompare(String(y))
            : labels.compare(String(x), String(y))
      if (diff) return direction === 'asc' ? diff : -diff
    }
    return 0
  })
}
