import { includesCourse, matchesStudent, type CourseScope } from './course-scope.ts'
import { isAssigned, type Data, type Student, type Task } from './types.ts'

// null means no restriction. An empty, malformed or ambiguous ID stays restricted.
export function signalId(params: URLSearchParams, key: 'student' | 'task') {
  const values = params.getAll(key)
  if (!values.length) return null
  return values.length === 1 ? values[0] : ''
}

export function signalLink(
  data: Pick<Data, 'students' | 'tasks'>,
  scope: CourseScope,
  studentId: string | null,
  taskId: string | null,
  focus: string,
  personal?: Student,
): {
  student: Student | undefined
  task: Task | undefined
  blocked: 'student' | 'task' | null
  outside: boolean
} {
  const student = data.students.find(
    (s) => s.id === studentId && (!personal || s.id === personal.id),
  )
  const who = personal ?? student
  const task = data.tasks.find((t) => t.id === taskId && (!who || isAssigned(who, t)))
  if (studentId !== null && !student) return { student, task, blocked: 'student', outside: false }
  if (taskId !== null && !task) return { student, task, blocked: 'task', outside: false }
  if (
    student &&
    (!matchesStudent(scope, student) || (focus && !student.courseIds.includes(focus)))
  ) {
    return { student, task, blocked: 'student', outside: true }
  }
  if (task && (!includesCourse(scope, task.courseId) || (focus && task.courseId !== focus))) {
    return { student, task, blocked: 'task', outside: true }
  }
  return { student, task, blocked: null, outside: false }
}
