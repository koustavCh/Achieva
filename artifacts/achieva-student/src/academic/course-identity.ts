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
const numericCode = /^\d+(?::\d+)*[\p{L}.-]*$/u
export function hasCourseQualifier(value: string) {
  const query = plain(value)
  return /(?:^| )(?:section|sec) /.test(query) || termPattern.test(query)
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
    if (startsWithCode(rest) || (numericCode.test(rest.split(' ')[0]!) && hasCourseQualifier(rest)))
      query = rest
  }
  // Keep explicit field boundaries from copied labels. In particular, the
  // "A" in Section 01 A must not come from Algorithms in Section 01.
  const parts = searchKey(input).split(/\s*·\s*/)
  if (text && parts[0] === text && startsWithCode(plain(parts.slice(1).join(' ')))) parts.shift()
  const copied = parts[1]?.match(/^(?:sec|section) (.+)$/)
  if (copied && key(parts[0]!) === compact) {
    const section = copied[1]!.replace(/ (?:winter|spring|summer|fall) \d{4}$/, '')
    if (sectionNumber(section) !== sectionNumber(c.section)) return false
  }
  // Bare searches support partial words. A code with an explicit section or
  // term must match as a unit, including its department and all its digits.
  const qualified = query.match(/^(.+?) (?:sec(?:tion)? |(?:winter|spring|summer|fall) \d{4}\b)/)
  // With no course code, “Section 01 Fall 2026” starts with a section
  // filter. Real codes such as SEC 101 still match the code loop below.
  if (qualified && !/^(?:section|sec) /.test(qualified[1]!)) {
    const prefix = key(qualified[1]!)
    const codeLike =
      /^[\p{L}.-]+ ?\d+[\p{L}\d.:-]*(?: \d+)*$/u.test(qualified[1]!) || numericCode.test(prefix)
    if (prefix !== compact && (codeLike || compact.startsWith(prefix) || copied)) return false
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
      if (!section) return false
      let candidate = words[++i]!
      while (
        i + 1 < words.length &&
        candidate.length < key(section).length &&
        sectionNumber(candidate) !== sectionNumber(section)
      )
        candidate += words[++i]!
      if (sectionNumber(candidate) !== sectionNumber(section)) return false
      const rest = words.slice(i + 1).join(' ')
      // A semester ends a plain-text section, just as a dot does in a copied
      // label. Extra short suffixes are section identifiers, not word fragments.
      if (rest && !copied && !rest.startsWith('section ') && !rest.startsWith('sec ')) {
        if (/^(?:\d+|\p{L})(?: |$)/u.test(rest)) return false
        if (termPattern.test(rest) && rest.match(termPattern)?.index !== 0) return false
      }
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
export function displayCourses(courses: Course[], showSection = false) {
  const codes = new Map<string, number>()
  for (const c of courses) codes.set(key(c.code), (codes.get(key(c.code)) ?? 0) + 1)
  return courses.map((c) => {
    const several = codes.get(key(c.code))! > 1
    if (!several && !c.semester && !(showSection && c.section)) return c
    return {
      ...c,
      code: c.code + ' · Section ' + c.section + (c.semester ? ' · ' + termLabel(c) : ''),
    }
  })
}
