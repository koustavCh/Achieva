import { searchKey } from './student-identity.ts'
import { includesCourse, matchesStudent, type CourseScope } from './course-scope.ts'
import { isAssigned, rawMeanGrade, rawScore, type Data, type Risk, type Student } from './types.ts'

export type SortField = 'name' | 'year' | 'average' | 'risk' | 'courses' | 'ungraded'
export type SortLevel = { field: SortField; direction: 'asc' | 'desc' }

export type RosterRow = {
  s: Student
  values: number[]
  byCourse: Map<string, number[]>
  mean: number | null
  risk: number | null
  ungraded: number
  courseCount: number
}

const names = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
const years = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Graduate']

function numericKey(row: RosterRow, field: Exclude<SortField, 'name'>): number | null {
  switch (field) {
    case 'year': {
      const index = years.indexOf(row.s.year)
      return index < 0 ? null : index
    }
    case 'average':
      return row.mean
    case 'risk':
      return row.risk
    case 'courses':
      return row.courseCount
    case 'ungraded':
      return row.ungraded
  }
}

function compare(a: RosterRow, b: RosterRow, levels: SortLevel[]) {
  for (const { field, direction } of levels) {
    const order = direction === 'asc' ? 1 : -1
    if (field === 'name') {
      const diff = names.compare(a.s.name, b.s.name)
      if (diff) return diff * order
      continue
    }
    const left = numericKey(a, field)
    const right = numericKey(b, field)
    if (left === right) continue
    // A missing grade or risk stays at the end of its group in either direction.
    if (left === null) return 1
    if (right === null) return -1
    return (left - right) * order
  }
  return names.compare(a.s.name, b.s.name) || (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0)
}

// Keep the IDs separate so two pairs cannot collide even if an ID contains a delimiter.
function byStudentTask<T extends { studentId: string; taskId: string }>(records: T[]) {
  const rows = new Map<string, Map<string, T>>()
  for (const entry of records) {
    let tasks = rows.get(entry.studentId)
    if (!tasks) rows.set(entry.studentId, (tasks = new Map()))
    tasks.set(entry.taskId, entry)
  }
  return rows
}

// Use the same eligibility rules for the roster, enrollment feedback and
// the explanation shown before opening this student's Gradebook.
export function rosterSearch(s: Student, search: string) {
  return searchKey([s.name, s.email, s.year].join(' ')).includes(searchKey(search))
}

export function hiddenByFilters(s: Student, scope: CourseScope, search: string) {
  const byCourse = !matchesStudent(scope, s)
  const bySearch = !rosterSearch(s, search)
  if (!byCourse) return bySearch ? 'the current search' : ''
  const courses = scope.match === 'all' ? 'the “All” course filter' : 'the course filter'
  return bySearch ? courses + ' and the current search' : courses
}

export function studentGradeScope(data: Data, s: Student, scope: CourseScope) {
  const courses = data.courses.filter((course) => s.courseIds.includes(course.id))
  const selected = courses.filter((course) => includesCourse(scope, course.id))
  const assigned = new Map(
    data.tasks.filter((task) => isAssigned(s, task)).map((task) => [task.id, task.courseId]),
  )
  const recorded = data.grades.filter((g) => g.studentId === s.id && assigned.has(g.taskId))
  const grades = recorded.filter((g) => includesCourse(scope, assigned.get(g.taskId)!))
  return { courses, selected, total: recorded.length, count: grades.length }
}

export function rosterRows(
  data: Data,
  risks: Risk[],
  scope: CourseScope,
  search: string,
  levels: SortLevel[],
): RosterRow[] {
  const needle = searchKey(search)
  const tasks = data.tasks.filter((task) => includesCourse(scope, task.courseId))
  const marks = byStudentTask(data.grades)
  const estimates = byStudentTask(risks)
  const rows: RosterRow[] = []
  for (const s of data.students) {
    if (!matchesStudent(scope, s)) continue
    if (!rosterSearch(s, needle)) continue
    const values: number[] = []
    const byCourse = new Map<string, number[]>()
    for (const cid of s.courseIds) if (includesCourse(scope, cid)) byCourse.set(cid, [])
    const completed = new Set(data.completed[s.id])
    const grades = marks.get(s.id)
    const forecasts = estimates.get(s.id)
    let risk: number | null = null
    let ungraded = 0
    for (const task of tasks) {
      if (!isAssigned(s, task)) continue
      const grade = grades?.get(task.id)
      if (grade) {
        const value = rawScore(grade, task)
        values.push(value)
        byCourse.get(task.courseId)!.push(value)
        continue
      }
      // Submitted work still needs a grade, but only open tasks contribute to risk.
      ungraded++
      if (completed.has(task.id)) continue
      const probability = forecasts?.get(task.id)?.probability
      if (probability !== undefined && (risk === null || probability > risk)) risk = probability
    }
    const mean = rawMeanGrade(values)
    rows.push({ s, values, byCourse, mean, risk, ungraded, courseCount: s.courseIds.length })
  }
  return rows.sort((a, b) => compare(a, b, levels))
}
