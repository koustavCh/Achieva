import type { Student } from './types.ts'

// Single-record URLs are also used by Overview, Students, Search and Risk signals.
// null is unrestricted, while an empty string represents an invalid restriction.
export type GradeChoice = string | string[] | null
export type GradeLink = {
  student: GradeChoice
  task: GradeChoice
  focusCourse: string | null
  tab: 'grades' | 'tasks'
}
export const gradeIds = (choice: GradeChoice) =>
  choice === null ? [] : typeof choice === 'string' ? [choice] : choice
export const gradeChoice = (ids: string[]): GradeChoice => (ids.length > 1 ? ids : (ids[0] ?? null))

// Large classes can exceed a server's URL limit. Store only oversized lists in
// the browser entry, with an explicit marker that blocks unscoped restores.
type Overflow = Partial<Record<'student' | 'task', string>>
export function readGradeLink(params: URLSearchParams, overflow?: Overflow): GradeLink {
  function single(key: string) {
    const ids = params.getAll(key)
    return ids.length > 1 ? '' : (ids[0] ?? null)
  }
  function selection(key: 'student' | 'task') {
    const one = single(key)
    const packed = single(key + 'Set')
    if (packed === null) return one
    if (one !== null) return ''
    const value = packed === '@' ? overflow?.[key] : packed
    if (typeof value !== 'string') return ''
    const ids = value.split(',')
    return ids.length > 1 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => /^[a-zA-Z0-9_.:-]{1,128}$/.test(id))
      ? ids
      : ''
  }
  return {
    student: selection('student'),
    task: selection('task'),
    focusCourse: single('focusCourse'),
    tab: params.has('tasks') ? 'tasks' : 'grades',
  }
}

// A roster link opens exactly one profile. Keep invalid links distinct from a
// plain visit, including gradebook-style lists and conflicting create actions.
export function readStudentLink(params: URLSearchParams, students: Student[]) {
  if (params.has('studentSet')) return null
  const ids = params.getAll('student')
  if (!ids.length) return undefined
  if (ids.length !== 1 || !ids[0] || params.has('new')) return null
  return students.find((s) => s.id === ids[0]) ?? null
}

export function writeGradeLink(params: URLSearchParams, link: GradeLink, overflow?: Overflow) {
  const next = new URLSearchParams(params)
  for (const key of [
    'new',
    'grade',
    'tasks',
    'student',
    'task',
    'studentSet',
    'taskSet',
    'focusCourse',
  ])
    next.delete(key)
  for (const key of ['student', 'task'] as const) {
    const value = link[key]
    if (Array.isArray(value)) {
      const list = value.join(',')
      if (overflow && encodeURIComponent(list).length > 3000) {
        overflow[key] = list
        next.set(key + 'Set', '@')
      } else next.set(key + 'Set', list)
    } else if (value !== null) next.set(key, value)
  }
  if (link.focusCourse !== null) next.set('focusCourse', link.focusCourse)
  if (link.tab === 'tasks') next.set('tasks', '1')
  return next.toString()
}

export function gradeStudents(students: Student[], choice: GradeChoice) {
  const ids = new Set(gradeIds(choice))
  return choice === null ? students : students.filter((student) => ids.has(student.id))
}
