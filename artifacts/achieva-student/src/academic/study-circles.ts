import { termLabel } from './course-identity.ts'
import { courseMatches } from './course-list.ts'
import { abbreviatedName, searchKey } from './student-identity.ts'
import type { Course, Data } from './types.ts'

export type StudyPeer = NonNullable<Data['studyPeers']>[number]

// Scope the directory before computing labels or counts. Only an instructor
// previewing a non-sample record can opt in to the broader roster.
export function studyPeersFor(
  data: Pick<Data, 'students' | 'preferences'>,
  studentId: string,
  activeIds: Set<string>,
  includeRoster = false,
): StudyPeer[] {
  const peers = data.students.flatMap((s) => {
    if (s.id === studentId || (!includeRoster && !s.demo)) return []
    const courseIds = s.courseIds.filter((id) => activeIds.has(id))
    if (!courseIds.length) return []
    const name = abbreviatedName(s.name)
    const circleIds = courseIds.filter((id) => data.preferences[s.id + ':circle:' + id] === 'yes')
    return [{ name, courseIds, circleIds }]
  })
  // Number collisions within the permitted directory, before any course
  // filter or query. Never use a surname, contact field or database ID.
  const counts = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const { name } of peers) {
    const key = searchKey(name)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const peer of peers) {
    const key = searchKey(peer.name)
    if (counts.get(key) === 1) continue
    const number = (seen.get(key) ?? 0) + 1
    seen.set(key, number)
    peer.name += ' · Classmate ' + number
  }
  return peers
}

// displayCourses can omit the section when the viewer sees only one
// offering. Always identify the section, even after filtering or archiving.
export function circleCourseLabel(c: Course) {
  const suffix = ' · Section ' + c.section + (c.semester ? ' · ' + termLabel(c) : '')
  return c.code.endsWith(suffix) ? c.code : c.code + suffix
}

export function circleLabel(c: Course) {
  return c.name + ' study circle · ' + circleCourseLabel(c)
}

export function circleAction(course: Course, joined: boolean) {
  const label = circleLabel(course)
  return {
    action: (joined ? 'Leave ' : 'Join ') + label,
    confirmation: (joined ? 'Left ' : 'Joined ') + label,
  }
}

export function circleSearch(courses: Course[], peers: StudyPeer[], input: string) {
  const query = searchKey(input)
  // Use the same matcher as Courses on each individual course. A section
  // suffix must never come from an adjacent course or a classmate's name.
  const matches = new Set(courses.filter((c) => courseMatches(c, query)).map((c) => c.id))
  const groups = courses.filter(
    (c) =>
      matches.has(c.id) ||
      searchKey(c.name + ' study circle').includes(query) ||
      searchKey(circleLabel(c)) === query ||
      searchKey(circleCourseLabel(c) + ' ' + c.name + ' study circle') === query,
  )
  const classmates = peers.flatMap((peer) => {
    const byName = searchKey(peer.name).includes(query)
    const shared = courses.filter(
      (c) => peer.courseIds.includes(c.id) && (byName || matches.has(c.id)),
    )
    return shared.length ? [{ peer, shared }] : []
  })
  return { groups, classmates }
}
