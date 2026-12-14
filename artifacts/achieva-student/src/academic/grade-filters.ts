import { gradeIds, gradeStudents, type GradeLink } from './gradebook-link.ts'
import { includesCourse, focusedCourse, matchesStudent, type CourseScope } from './course-scope.ts'
import { isAssigned, rawScore, type Data, type Grade, type Student, type Task } from './types.ts'
import { signalTaskLabels } from './signal-task-labels.ts'
import { searchKey } from './student-identity.ts'
import { matchesTaskReference } from './task-details.ts'

// Completion is reported by the student. Only an instructor score changes
// the grade filter and the points shown in the Gradebook.
export function awaitingGrade(
  data: Pick<Data, 'completed'>,
  studentId: string,
  taskId: string,
  grade?: Grade,
) {
  return !grade && !!data.completed[studentId]?.includes(taskId)
}

export const grading = ['Graded', 'Ungraded'] as const
export const deadlines = ['Upcoming', 'Due today', 'Past due'] as const
export type GradeStatus = (typeof grading)[number] | (typeof deadlines)[number]
export function readStatuses(value: unknown) {
  return [...grading, ...deadlines].filter(
    (status) => Array.isArray(value) && value.includes(status),
  )
}

// Local calendar boundaries account for days that are not 24 hours long.
export function deadline(due: number, now: number): (typeof deadlines)[number] {
  if (due <= now) return 'Past due'
  const tomorrow = new Date(now)
  tomorrow.setHours(24, 0, 0, 0)
  return due < tomorrow.getTime() ? 'Due today' : 'Upcoming'
}

export function gradeScope(data: Data, scope: CourseScope, link: GradeLink) {
  const focus = focusedCourse(scope, link.focusCourse)
  // Back can restore a course link after the shared filter has changed elsewhere.
  // A conflicting or stale link must never fall back to an unrestricted list.
  const unavailableCourse =
    link.focusCourse !== null && (!focus || !data.courses.some((c) => c.id === focus))
  const roster = (unavailableCourse ? [] : data.students)
    .filter((s) => matchesStudent(scope, s) && (!focus || s.courseIds.includes(focus)))
    .sort((a, b) => a.name.localeCompare(b.name))
  const students = gradeStudents(roster, link.student)
  const studentIds = gradeIds(link.student)
  // Tasks uses the existing student and course scope only. Grade-only controls
  // may be restored on return, but never change counts or actions in Tasks.
  const taskIds = link.tab === 'grades' ? gradeIds(link.task) : []
  const chosen = new Set(taskIds)
  const tasks = (unavailableCourse ? [] : data.tasks)
    .filter(
      (t) =>
        includesCourse(scope, t.courseId) &&
        (!focus || t.courseId === focus) &&
        (!studentIds.length || students.some((s) => isAssigned(s, t))),
    )
    .sort((a, b) => Date.parse(b.due) - Date.parse(a.due))
  const activeTasks = chosen.size ? tasks.filter((t) => chosen.has(t.id)) : tasks
  // Archived enrollments stay on the student record for restoration. Only
  // suggest an active section that can serve the selected student(s).
  const taskCourse =
    !unavailableCourse &&
    data.courses.find(
      (c) =>
        includesCourse(scope, c.id) &&
        (!focus || c.id === focus) &&
        (!studentIds.length || students.some((s) => s.courseIds.includes(c.id))),
    )
  return {
    defaultTaskCourse: taskCourse ? taskCourse.id : undefined,
    unavailableCourse,
    roster,
    students,
    studentIds,
    tasks,
    activeTasks,
    taskIds,
    unavailableStudents: studentIds.length ? studentIds.length - students.length : 0,
    unavailableTasks: taskIds.length ? taskIds.length - activeTasks.length : 0,
  }
}

// Only offer choices which can complete at least one pair in the current scope.
// Keep the roster/task order intact, including selections spanning courses.
export function eligibleGradeChoices(students: Student[], tasks: Task[]) {
  return {
    students: students.filter((s) => tasks.some((t) => isAssigned(s, t))),
    tasks: tasks.filter((t) => students.some((s) => isAssigned(s, t))),
  }
}

// A button's accessible name must identify its course even when read
// independently. Reuse the same duplicate-title qualifiers as Risk signals.
export function gradeTaskLabels(data: Pick<Data, 'tasks' | 'courses'>) {
  const label = signalTaskLabels(data.tasks, data.courses)
  return (task: Task) => {
    const { course, qualifier } = label(task)
    return task.title + (qualifier || ' · ' + course)
  }
}

export const gradeKey = (g: Pick<Grade, 'studentId' | 'taskId'>) =>
  JSON.stringify([g.studentId, g.taskId])
export function gradeRows(
  students: Student[],
  tasks: Task[],
  grades: Map<string, Grade>,
  search: string,
  statuses: GradeStatus[],
  now: number,
  allTasks: readonly Task[] = tasks,
) {
  const needle = searchKey(search)
  const marks = grading.filter((label) => statuses.includes(label))
  const dates = deadlines.filter((label) => statuses.includes(label))
  return tasks.flatMap((t) => {
    if (dates.length && !dates.includes(deadline(Date.parse(t.due), now))) return []
    const byReference = matchesTaskReference(t, allTasks, needle)
    return students
      .filter(
        (s) =>
          isAssigned(s, t) &&
          (!needle ||
            byReference ||
            searchKey([t.title, t.kind, s.name, s.email].join(' ')).includes(needle)),
      )
      .flatMap((s) => {
        const key = gradeKey({ studentId: s.id, taskId: t.id })
        const g = grades.get(key)
        if (marks.length && !marks.includes(g ? 'Graded' : 'Ungraded')) return []
        return [{ s, t, g, key, value: g ? rawScore(g, t) : null }]
      })
  })
}
