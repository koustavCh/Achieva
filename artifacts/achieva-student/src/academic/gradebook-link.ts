import type { Student } from './types.ts'

// null means explicitly unrestricted. Empty and duplicate IDs must fail closed,
// even on the first render before a dialog or selection handler can run.
export type GradeLink = {
  student: string | null
  task: string | null
  focusCourse: string | null
  tab: 'grades' | 'tasks'
}

export function readGradeLink(params: URLSearchParams): GradeLink {
  function single(key: string) {
    const ids = params.getAll(key)
    return ids.length > 1 ? '' : (ids[0] ?? null)
  }
  return {
    student: single('student'),
    task: single('task'),
    focusCourse: single('focusCourse'),
    tab: params.has('tasks') ? 'tasks' : 'grades',
  }
}

export function writeGradeLink(params: URLSearchParams, link: GradeLink) {
  const next = new URLSearchParams(params)
  // Consume only one-shot commands. The selection itself belongs to this history entry.
  for (const key of ['new', 'grade', 'tasks']) next.delete(key)
  for (const key of ['student', 'task', 'focusCourse'] as const) {
    const id = link[key]
    if (id === null) next.delete(key)
    else next.set(key, id)
  }
  if (link.tab === 'tasks') next.set('tasks', '1')
  return next.toString()
}

export function gradeStudents(students: Student[], id: string | null) {
  return id === null ? students : students.filter((student) => student.id === id)
}
