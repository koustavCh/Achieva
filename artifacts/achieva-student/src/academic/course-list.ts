import { sectionNumber, termLabel, termOrder } from './course-identity.ts'
import { matchesStudent, type CourseScope } from './course-scope.ts'
import { searchKey } from './student-identity.ts'
import {
  averageGrade,
  isAssigned,
  rawScore,
  rawMeanGrade,
  type Course,
  type Data,
  type Student,
} from './types.ts'

export function courseSummary(data: Data, course: Course, scope: CourseScope, learner?: Student) {
  const roster = learner
    ? [learner]
    : data.students.filter((s) => s.courseIds.includes(course.id) && matchesStudent(scope, s))
  const students = new Map(roster.map((s) => [s.id, s]))
  const tasks = data.tasks
    .filter((t) => t.courseId === course.id && (!learner || isAssigned(learner, t)))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due))
  const taskMap = new Map(tasks.map((t) => [t.id, t]))
  const grades = data.grades.flatMap((g) => {
    const student = students.get(g.studentId)
    const task = taskMap.get(g.taskId)
    return student && task && isAssigned(student, task) ? [{ ...g, pct: rawScore(g, task) }] : []
  })
  const done = new Set(
    learner ? [...(data.completed[learner.id] ?? []), ...grades.map((g) => g.taskId)] : [],
  )
  const active = tasks.filter((t) => !done.has(t.id))
  const closedPairs = new Set<string>()
  for (const s of roster)
    for (const taskId of data.completed?.[s.id] ?? [])
      if (taskMap.has(taskId)) closedPairs.add(JSON.stringify([s.id, taskId]))
  const scores = grades.map((g) => g.pct)
  return {
    course,
    closedPairs,
    tasks,
    grades,
    roster,
    done,
    active,
    mean: rawMeanGrade(scores),
    avg: averageGrade(scores),
  }
}

export const courseOrders = {
  default: 'Default order',
  latest: 'Newest semester',
  name: 'Name A–Z',
  code: 'Course code',
  teacher: 'Instructor A–Z',
  highest: 'Highest average',
  lowest: 'Lowest average',
  largest: 'Most students',
  smallest: 'Fewest students',
}
export type CourseOrder = keyof typeof courseOrders
// A dashboard shortcut starts with the exact selection from Overview. Only
// the same learner's Back/Forward visit may restore a search within that scope.
export function overviewCourseVisit(
  params: URLSearchParams,
  studentId: string | undefined,
  scope: CourseScope,
) {
  return studentId && params.get('from') === 'overview'
    ? JSON.stringify([studentId, scope.ids])
    : undefined
}

export function courseListOptions(saved: unknown, visit?: string) {
  const record = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const options = visit && record.visit !== visit ? {} : record
  const order: CourseOrder =
    typeof options.order === 'string' && Object.hasOwn(courseOrders, options.order)
      ? (options.order as CourseOrder)
      : 'default'
  return {
    term: typeof options.term === 'string' ? options.term : '',
    query: typeof options.query === 'string' ? options.query : '',
    order,
  }
}

export type CourseSummary = ReturnType<typeof courseSummary>
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
export function courseMatches(c: Course, query: string) {
  const fields = searchKey(
    [
      c.code,
      c.name,
      c.instructor,
      c.room,
      termLabel(c),
      'Section ' + c.section,
      c.code.replace(/\s/g, ''),
    ].join(' '),
  )
  const input = searchKey(query)
  const code = searchKey(c.code)
  // A literal course code such as SEC 101 takes precedence over section syntax.
  const term = input === code || input.startsWith(code + ' ') ? input.slice(code.length) : input
  for (const part of term.matchAll(/(?:^|\s)(?:section|sec)\s+(\S+)/g)) {
    if (sectionNumber(part[1]) !== sectionNumber(c.section)) return false
  }
  const remaining = term.replace(/(?:^|\s)(?:section|sec)\s+\S+/g, ' ')
  return remaining.split(' ').every((word) => fields.includes(word))
}

export function compareCourses(a: CourseSummary, b: CourseSummary, order: CourseOrder) {
  const x = a.course,
    y = b.course
  if (order === 'default') return 0
  let difference = 0
  if (order === 'latest') difference = termOrder(y) - termOrder(x)
  if (order === 'highest' || order === 'lowest') {
    if (a.mean === null && b.mean !== null) return 1
    if (b.mean === null && a.mean !== null) return -1
    difference = ((a.mean ?? 0) - (b.mean ?? 0)) * (order === 'highest' ? -1 : 1)
  }
  if (order === 'largest' || order === 'smallest')
    difference = (a.roster.length - b.roster.length) * (order === 'largest' ? -1 : 1)
  if (order === 'teacher') difference = collator.compare(x.instructor, y.instructor)
  if (order === 'name') difference = collator.compare(x.name, y.name)
  return (
    difference ||
    collator.compare(x.code, y.code) ||
    collator.compare(x.section, y.section) ||
    termOrder(y) - termOrder(x) ||
    collator.compare(x.name, y.name) ||
    x.id.localeCompare(y.id)
  )
}
