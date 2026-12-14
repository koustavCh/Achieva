import { searchKey } from './student-identity.ts'
import { taskDeadline, taskQualifier } from './task-details.ts'
import { dateLabel, type Course, type Task } from './types.ts'

function duplicates(keys: string[]) {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const key of keys) {
    if (seen.has(key)) repeated.add(key)
    seen.add(key)
  }
  return repeated
}

export function courseLabels(courses: readonly Course[]) {
  const codes = new Map<string, string>()
  const sectionKey = (c: Course) => JSON.stringify([searchKey(c.code), searchKey(c.section || '')])
  const duplicateCodes = duplicates(courses.map((c) => searchKey(c.code)))
  const duplicateSections = duplicates(courses.map(sectionKey))
  for (const course of courses) {
    let code = course.code
    if (duplicateCodes.has(searchKey(code)) && course.section)
      code += ' · Section ' + course.section
    if (duplicateSections.has(sectionKey(course))) code += ' · ' + course.id
    codes.set(course.id, code)
  }
  return codes
}

// Use the full workspace so narrowing a list never removes a distinguishing label.
// Format once per displayed task, even when many students share it.
export function signalTaskLabels(
  tasks: readonly Task[],
  courses: readonly Course[],
  includeYear = false,
) {
  const titles = duplicates(tasks.map((t) => searchKey(t.title)))
  const codes = courseLabels(courses)
  const labels = new Map<string, { due: string; course: string; qualifier: string }>()
  return (task: Task) => {
    const saved = labels.get(task.id)
    if (saved) return saved
    const course = codes.get(task.courseId) ?? task.courseId
    const detail = taskQualifier(task, tasks, '')
    const repeated = !!detail || titles.has(searchKey(task.title))
    const label = {
      course,
      due: detail || (includeYear ? taskDeadline(task) : dateLabel(task.due)),
      qualifier: repeated ? ' · ' + course + (detail ? ' · ' + detail : '') : '',
    }
    labels.set(task.id, label)
    return label
  }
}
