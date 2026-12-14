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
// Search the stored identity, regardless of whether the current viewer sees a
// short code or a full label. Separators used by the UI aren't search terms.
const plain = (value: string) => searchKey(value.replace(/·/g, ' '))
const termPattern = /\b(?:winter|spring|summer|fall) \d{4}\b/
export function hasCourseQualifier(value: string) {
  return /(?:^| )(?:section|sec) /.test(value) || termPattern.test(value)
}
export function matchesCourseQuery(c: Course, input: string, extra: string, title = '') {
  let query = plain(input)
  if (!query) return true
  const code = plain(c.code.split(' · Section ')[0])
  const compact = code.replace(/ /g, '')
  const text = plain(title)
  // "Read Section 2" and "Fall 2025 review" are literal titles, even when
  // this student's section or semester is different. Also allow a full
  // course label alongside a title, retaining any explicit course filters.
  const name = plain(c.name)
  if (query === text || query === name) return true
  const codes = [code, compact]
  const startsWithCode = (value: string) =>
    codes.some((prefix) => value === prefix || value.startsWith(prefix + ' '))
  // A pasted task label has the title first. Isolate it before interpreting
  // the course label, so “Section 2 · CS 301 · Section 01” keeps its meaning.
  if (text && query.startsWith(text + ' ')) {
    const rest = query.slice(text.length + 1)
    if (startsWithCode(rest)) query = rest
  }
  // While typing a bare code, partial matches are useful. Once the user
  // appends an explicit section, CS 301 must no longer match CS 3010.
  const qualified = query.match(/^(.+?) (?:sec|section) /)
  if (qualified) {
    const prefix = qualified[1]!.replace(/ /g, '')
    if (prefix !== compact && compact.startsWith(prefix)) return false
  }
  for (const prefix of codes) {
    if (query === prefix) return true
    if (query.startsWith(prefix + ' ')) {
      query = query.slice(prefix.length + 1)
      break
    }
  }
  // Do not consume a standalone section or semester in a course-first
  // query as a title. A sibling task can be named exactly “Fall 2026”.
  for (const literal of [text, name]) {
    if (!hasCourseQualifier(literal) || literal.match(termPattern)?.[0] === literal) continue
    const isSection = /^(?:section|sec) /.test(literal)
    if (query === literal && !isSection) return true
    if (query.endsWith(' ' + literal)) {
      const before = query.slice(0, -literal.length - 1)
      if (!isSection || /^(?:section|sec) /.test(before)) query = before
      break
    }
  }
  const term = searchKey(termLabel(c))
  for (const [label] of query.matchAll(new RegExp(termPattern, 'g'))) {
    if (label !== term) return false
  }
  const words = query.split(' ')
  const section = plain(c.section || '')
  const fields = plain([code, compact, c.name, termLabel(c), 'Section', section, extra].join(' '))
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if ((word === 'section' || word === 'sec') && i + 1 < words.length) {
      // Consume the complete section, including internal spaces. Never use
      // arbitrary date, point or course-code digits for a section match.
      const count = section.split(' ').length
      const candidate = words.slice(i + 1, i + count + 1).join(' ')
      if (!section) return false
      if (sectionNumber(candidate) === sectionNumber(section)) i += count
      else if (sectionNumber(words[i + 1]!) === sectionNumber(section)) i++
      else return false
      if (/^\d+$/.test(words[i + 1] ?? '') && /[a-z]$/i.test(section)) return false
    } else if (!fields.includes(word)) return false
  }
  return true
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
