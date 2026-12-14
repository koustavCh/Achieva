import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { displayCourses } from './course-identity.ts'
import { courseMatches } from './course-list.ts'
import { initial } from './student-identity.ts'
import { circleCourseLabel, circleLabel, circleSearch, studyPeersFor } from './study-circles.ts'

// Exercise the actual Student response alongside the instructor preview directory.
const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { studentData } = await import('../../server/student-access.ts')
hooks.deregister()

const cs = {
  id: 'cs',
  code: 'CS 301',
  name: 'Algorithms',
  section: '01',
  instructor: 'Lee',
  room: 'Hall 2',
}
const math = { ...cs, id: 'math', code: 'MATH 240', name: 'Linear Algebra' }
const suffix = { ...cs, id: 'lab', section: '01 A' }
const fall = { ...cs, id: 'fall', semester: 'Fall', year: 2026 }
const spring = { ...cs, id: 'spring', semester: 'Spring', year: 2027 }
const ids = (courses) => courses.map((c) => c.id)
const learner = (id, name, courseIds, demo = true) => ({
  id,
  name,
  courseIds,
  demo,
  email: id + '@example.org',
})

function roster() {
  return {
    courses: [cs, math, suffix, { ...cs, id: 'old', section: '03', archived: true }],
    students: [
      learner('me', 'Maya Patel', ['cs', 'math', 'old']),
      learner('one', 'Ari Kim', ['cs', 'math', 'old', 'lab']),
      learner('private', 'Ari Knox', ['cs'], false),
      learner('unshared', 'Ari King', ['lab', 'old']),
    ],
    preferences: {
      'me:circle:cs': 'yes',
      'me:circle:math': 'yes',
      'one:circle:cs': 'yes',
      'one:circle:old': 'yes',
      'one:circle:lab': 'yes',
      'private:circle:cs': 'yes',
    },
    tasks: [],
    grades: [],
    plans: [],
    reminders: [],
    completed: {},
    dismissed: [],
  }
}

test('sample preview and Student count only sample peers in shared active sections', () => {
  const data = roster()
  const expected = [{ name: 'Ari K.', courseIds: ['cs', 'math'], circleIds: ['cs'] }]
  const preview = () => studyPeersFor(data, 'me', new Set(['cs', 'math']))
  assert.deepEqual(preview(), expected)
  assert.deepEqual(studentData(data, 'me').studyPeers, expected)
  data.students.push(learner('other', 'Ren Taylor', ['cs'], false))
  data.preferences['other:circle:cs'] = 'yes'
  assert.deepEqual(preview(), expected)
  assert.deepEqual(studentData(data, 'me').studyPeers, expected)
  assert.deepEqual(studyPeersFor(data, 'private', new Set(['cs']), true), [
    { name: 'Maya P.', courseIds: ['cs'], circleIds: ['cs'] },
    { name: 'Ari K.', courseIds: ['cs'], circleIds: ['cs'] },
    { name: 'Ren T.', courseIds: ['cs'], circleIds: ['cs'] },
  ])
})

test('duplicate aliases are assigned before filtering and do not reveal private classmates', () => {
  const data = roster()
  data.students.push(learner('two', 'Ari Kane', ['math']))
  const peers = studentData(data, 'me').studyPeers
  assert.deepEqual(peers, [
    { name: 'Ari K. · Classmate 1', courseIds: ['cs', 'math'], circleIds: ['cs'] },
    { name: 'Ari K. · Classmate 2', courseIds: ['math'], circleIds: [] },
  ])
  assert.deepEqual(studyPeersFor(data, 'me', new Set(['cs', 'math'])), peers)
  assert.deepEqual(circleSearch([math], peers, 'classmate 2').classmates, [
    { peer: peers[1], shared: [math] },
  ])
  assert.deepEqual(circleSearch([cs], peers, 'Ari K.').classmates, [
    { peer: peers[0], shared: [cs] },
  ])
  assert.deepEqual(circleSearch([math], peers, 'Kane').classmates, [])
})

test('peer initials preserve complete characters and searches normalize accents and spaces', () => {
  const data = roster()
  data.students[1].name = '  Renée   𠮷野  '
  data.students.push(learner('two', '𠮷野 A\u0301vila', ['cs']))
  const peers = studentData(data, 'me').studyPeers
  assert.deepEqual(
    peers.map((p) => p.name),
    ['Renée 𠮷.', '𠮷野 Á.'],
  )
  assert.deepEqual(studyPeersFor(data, 'me', new Set(['cs', 'math'])), peers)
  assert.equal(initial(peers[1].name), '𠮷')
  assert.equal(initial('Q\u0307in'), 'Q\u0307')
  for (const q of ['Renée 𠮷.', '  RENE\u0301E    𠮷.  ']) {
    assert.deepEqual(circleSearch([cs], peers, q).classmates, [{ peer: peers[0], shared: [cs] }])
  }
})

test('a course search narrows each peer row to the same courses as the course filter', () => {
  const peers = studentData(roster(), 'me').studyPeers
  const all = circleSearch([cs, math], peers, 'Ari')
  assert.deepEqual(all.classmates, [{ peer: peers[0], shared: [cs, math] }])
  for (const [q, course] of [
    [' CS301 ', cs],
    ['math 240', math],
    ['Linear Algebra', math],
  ]) {
    const result = circleSearch([cs, math], peers, q)
    assert.deepEqual(result, circleSearch([course], peers, ''))
    assert.deepEqual(result.groups, [course])
    assert.deepEqual(result.classmates, [{ peer: peers[0], shared: [course] }])
  }
  assert.deepEqual(peers[0].circleIds, ['cs'])
  assert.deepEqual(circleSearch([math], peers, 'CS 301'), { groups: [], classmates: [] })
})

test('course, section and term queries select exactly the matching groups and classmates', () => {
  const courses = displayCourses([
    cs,
    suffix,
    fall,
    spring,
    { ...fall, id: 'mcs', code: 'MCS 301' },
    { ...fall, id: 'long', code: 'CS 3010' },
  ])
  const peers = courses.map((c, i) => ({ name: 'Peer ' + i, courseIds: [c.id], circleIds: [] }))
  const queries = [
    ['cs301 sec 001', ['cs', 'fall', 'spring']],
    ['CS 301 · Section 01', ['cs', 'fall', 'spring']],
    ['CS 301 · Section 01 A', ['lab']],
    ['CS 301 Section 01 A', ['lab']],
    ['CS301 sec 01 A', ['lab']],
    ['CS 301 · Section 01 B', []],
    ['CS301 Section 01 Fall 2026', ['fall']],
    ['CS 301 Fall 2026', ['fall']],
    ['Section 01 Fall 2026', ['fall', 'mcs', 'long']],
    ['sec 1 · Fall 2026', ['fall', 'mcs', 'long']],
    ['Section 1 · Spring 2027', ['spring']],
    ['Section 01 A Fall 2026', []],
    ['CS 301 · Section 01 · Fall 2027', []],
  ]
  for (const c of courses) {
    // A copied course label with no term matches the same section in all terms.
    const expected = c.id === 'cs' ? ['cs', 'fall', 'spring'] : [c.id]
    queries.push([c.code, expected], [c.code + ' · ' + c.name, expected])
  }
  for (const [q, expected] of queries) {
    const result = circleSearch(courses, peers, q)
    assert.deepEqual(ids(courses.filter((c) => courseMatches(c, q))), expected, q)
    assert.deepEqual(ids(result.groups), expected, q)
    assert.deepEqual(
      result.classmates.flatMap(({ peer }) => peer.courseIds),
      expected,
      q,
    )
    assert.deepEqual(
      result.classmates.flatMap(({ shared }) => ids(shared)),
      expected,
      q,
    )
  }
})

test('circle actions identify the same course once, even with identical names across terms', () => {
  const courses = [cs, suffix, fall, spring]
  const expected = [
    'CS 301 · Section 01',
    'CS 301 · Section 01 A',
    'CS 301 · Section 01 · Fall 2026',
    'CS 301 · Section 01 · Spring 2027',
  ]
  for (const view of [courses, displayCourses(courses)]) {
    assert.deepEqual(view.map(circleCourseLabel), expected)
    for (const [i, course] of view.entries()) {
      const label = 'Algorithms study circle · ' + expected[i]
      assert.equal(circleLabel(course), label)
      assert.deepEqual(circleSearch(view, [], label).groups, [course])
    }
    assert.deepEqual(circleSearch(view, [], 'Algorithms study circle').groups, view)
  }
})

test('SEC department codes can still precede a semester or a qualified section', () => {
  const seminar = { ...fall, section: '02', code: 'SEC 101' }
  const pasted = 'SEC 101 · Section 02 · Fall 2026 Algorithms study circle'
  assert.deepEqual(circleSearch([spring, seminar], [], pasted).groups, [seminar])
  assert(courseMatches(seminar, 'SEC 101 Fall 2026'))
  assert(courseMatches(seminar, 'SEC 101 Section 02 Fall 2026'))
  assert(!courseMatches(seminar, 'SEC 101 Section 01 Fall 2026'))
  assert(!courseMatches(seminar, 'SEC 101 Fall 2027'))
  assert(!courseMatches(fall, 'SEC 101 Fall 2026'))
})
