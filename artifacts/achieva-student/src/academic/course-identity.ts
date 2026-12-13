import type { Course } from './types.ts'
import { searchKey } from './student-identity.ts'
export const semesters = ['Winter', 'Spring', 'Summer', 'Fall'] as const
export const termLabel = (course: Course) =>
  course.semester && course.year ? course.semester + ' ' + course.year : 'Unassigned'
export const termOrder = (c: Course) =>
  (c.year ?? 0) * 4 + semesters.findIndex((t) => t === c.semester)
const key = (s: string) => searchKey(s).replace(/\s/g, '')
export const sectionNumber = (section: string) => key(section).replace(/^0+(?=\d+$)/, '')
export function sectionKey(c: Course) {
  return JSON.stringify([key(c.code), sectionNumber(c.section), termLabel(c)])
}
export function identityProblem(c: Course, courses: Course[]) {
  if (
    (c.semester !== undefined || c.year !== undefined) &&
    (!semesters.some((t) => t === c.semester) ||
      !Number.isInteger(c.year) ||
      c.year! < 1900 ||
      c.year! > 2200)
  )
    return 'Select a semester and a four-digit year from 1900 through 2200.'
  const duplicate = courses.find(
    (other) => other.id !== c.id && sectionKey(other) === sectionKey(c),
  )
  if (duplicate)
    return (
      'This course code, section and semester already exist.' +
      (duplicate.archived
        ? ' Restore the archived section instead.'
        : ' Choose a different section or semester.')
    )
  return ''
}
export function displayCourses(courses: Course[]) {
  const codes = new Map<string, number>()
  for (const c of courses) codes.set(key(c.code), (codes.get(key(c.code)) ?? 0) + 1)
  return courses.map((c) => {
    const several = codes.get(key(c.code))! > 1
    if (!several && !c.semester) return c
    return {
      ...c,
      code: c.code + ' · Section ' + c.section + (c.semester ? ' · ' + termLabel(c) : ''),
    }
  })
}
