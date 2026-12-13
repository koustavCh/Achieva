import type { Data, Grade } from './types.ts'

type GradeEdit = [studentId: string, taskId: string, points: number | null]
export type WorkspaceUpdate = {
  fields: Partial<Omit<Data, 'grades'>>
  grades: GradeEdit[]
}
const key = (g: Grade) => JSON.stringify([g.studentId, g.taskId])

// Only changed collections and grade pairs travel to the server. Unchanged
// grades and all historical predictions stay on the server during an edit.
export function workspaceUpdate(before: Data, after: Data): WorkspaceUpdate {
  const fields: WorkspaceUpdate['fields'] = { emailEnabled: after.emailEnabled }
  for (const name of [
    'courses',
    'students',
    'tasks',
    'plans',
    'reminders',
    'completed',
    'dismissed',
    'preferences',
    'mailTemplate',
    'mailManual',
    'mailCourses',
  ] as const) {
    if (JSON.stringify(before[name]) !== JSON.stringify(after[name]))
      Object.assign(fields, { [name]: after[name] })
  }
  const prior = new Map(before.grades.map((g) => [key(g), g]))
  const grades: GradeEdit[] = []
  for (const grade of after.grades) {
    const pair = key(grade)
    if (prior.get(pair)?.points !== grade.points)
      grades.push([grade.studentId, grade.taskId, grade.points])
    prior.delete(pair)
  }
  for (const g of prior.values()) grades.push([g.studentId, g.taskId, null])
  return { fields, grades }
}
