import test from 'node:test'
import assert from 'node:assert/strict'
import {
  courseMatches,
  compareCourses,
  courseSummary,
  courseListOptions,
  overviewCourseVisit,
} from './course-list.ts'
import { unrestricted } from './course-scope.ts'
const c = {
  code: 'CS 301',
  name: 'Algorithms',
  instructor: 'Lena Ortiz',
  room: 'Hall 205',
  section: '02',
  id: 'a',
}
const data = {
  students: [
    { id: 's', courseIds: ['a', 'b'] },
    { id: 't', courseIds: ['a'] },
  ],
  tasks: [{ courseId: 'a', id: 'quiz', maxPoints: 10 }],
  grades: [
    { studentId: 's', taskId: 'quiz', points: 8 },
    { studentId: 't', taskId: 'quiz', points: 0 },
  ],
}
test('course search combines code, section, instructor, title and room without case sensitivity', () => {
  for (const q of ['  cs301 ORTIZ', 'hall algorithms', 'Section 02', '205', 'CS 301'])
    assert(courseMatches(c, q))
  assert(!courseMatches(c, 'section 09'))
  assert(!courseMatches(c, 'section 01'))
  assert(courseMatches(c, 'CS301 sec 02'))
  assert(courseMatches(c, 'CS301 section 2'))
  assert(courseMatches(c, 'CS 301 sec 002'))
  assert(!courseMatches(c, 'CS301 section 20'))
  assert(courseMatches({ ...c, code: 'SEC 101' }, 'SEC 101'))
  assert(courseMatches({ ...c, code: 'SEC 101' }, 'SEC 101 section 2'))
  assert(!courseMatches({ ...c, code: 'SEC 101' }, 'SEC 101 section 1'))
})
test('course filters recompute the roster, equal-weight average and counts for All vs Any', () => {
  const any = courseSummary(data, c, { ids: ['a', 'b'], match: 'any' })
  const all = courseSummary(data, c, { ids: ['a', 'b'], match: 'all' })
  assert.deepEqual(
    [any.roster.length, any.avg, all.roster.length, all.avg],
    [2, '40.0%', 1, '80.0%'],
  )
  const empty = courseSummary(data, { ...c, id: 'b' }, unrestricted)
  for (const order of ['highest', 'lowest']) assert(compareCourses(any, empty, order) < 0)
  assert(compareCourses(any, all, 'highest') > 0)
  assert(compareCourses(any, all, 'largest') < 0)
})
import { activeWorkspace, removeEmptyCourse } from './course-records.ts'
test('archived sections retain their records but leave active tasks, plans and reminders', () => {
  const d = {
    ...structuredClone(data),
    courses: [
      { ...c, archived: true },
      { ...c, id: 'b' },
    ],
    plans: [{ courseId: 'a' }],
    reminders: [{ taskId: 'quiz' }, { title: 'Personal' }],
    preferences: {},
  }
  const active = activeWorkspace(d)
  assert.deepEqual(
    [active.tasks.length, active.grades.length, active.plans.length, active.reminders.length],
    [0, 0, 0, 1],
  )
  assert.equal(d.grades.length, 2)
  assert.throws(() => removeEmptyCourse(d, 'a'))
  d.courses.push({ ...c, id: 'empty' })
  removeEmptyCourse(d, 'empty')
  assert.equal(d.courses.length, 2)
})
import { displayCourses, identityProblem } from './course-identity.ts'
test('distinguish course code, semester, year and section, including archived duplicates', () => {
  const a = { ...c, semester: 'Fall', year: 2026 },
    b = { ...a, id: 'b', year: 2027 }
  assert.equal(identityProblem(a, [b]), '')
  assert.equal(identityProblem(a, [{ ...b, section: '03', year: 2026 }]), '')
  assert.match(
    identityProblem(a, [{ ...b, code: 'cs301', year: 2026, section: '2', archived: true }]),
    /Restore/,
  )
  assert.match(identityProblem({ ...a, year: 1 }, []), /four-digit/)
  assert.deepEqual(
    displayCourses([a, b]).map((c) => c.code),
    ['CS 301 · Section 02 · Fall 2026', 'CS 301 · Section 02 · Fall 2027'],
  )
  assert.equal(a.code, 'CS 301')
  assert(courseMatches(b, 'Fall 2027 CS301'))
})
import { changeEnrollment } from './enrollment.ts'
test('direct enroll/unenroll preserves other sections, timestamps and unrelated alerts', () => {
  const d = {
    ...structuredClone(data),
    courses: [c, { ...c, id: 'b' }],
    plans: [],
    reminders: [
      { studentId: 's', courseId: 'a' },
      { studentId: 's', title: 'Personal' },
    ],
    preferences: { 's:circle:a': 'yes' },
    completed: { s: ['quiz'] },
    dismissed: ['due:s:quiz'],
  }
  const now = '2026-02-01T12:00:00.000Z'
  assert.throws(() => changeEnrollment(d, 'a', [], ['t'], true, now))
  changeEnrollment(d, 'b', ['t'], [], false, now)
  assert.equal(d.students[1].enrolledAt.b, now)
  changeEnrollment(d, 'a', [], ['s'], false, now)
  assert.deepEqual(d.students[0].courseIds, ['b'])
  assert.equal(d.grades.length, 1)
  assert.equal(d.reminders.length, 1)
  assert.deepEqual(d.completed.s, [])
  assert.deepEqual(d.preferences, {})
  assert.deepEqual(d.dismissed, [])
  changeEnrollment(d, 'a', ['s'], [], true, now)
  assert(!d.students[0].enrolledAt?.a)
})
import {
  courseReport,
  reportRows,
  reportHeader,
  percent,
  csvText,
  weightsValid,
} from './course-report.ts'
test('weighted category means, missing categories and inactive records are explicit', () => {
  const course = { ...c, weights: { Quiz: 20, Exam: 60, Lab: 20 } }
  const d = {
    ...data,
    tasks: [
      { ...data.tasks[0], kind: 'Quiz' },
      { id: 'exam', courseId: 'a', maxPoints: 10, kind: 'Exam' },
      { id: 'lab', courseId: 'a', maxPoints: 5, kind: 'Lab' },
    ],
    grades: [...data.grades, { studentId: 's', taskId: 'exam', points: 10 }],
    completed: { s: ['lab'] },
  }
  const s = courseSummary(d, course, unrestricted)
  const risks = ['s', 't', 'other'].flatMap((studentId) =>
    d.tasks.map((t) => ({ studentId, taskId: t.id, level: 'High' })),
  )
  const r = courseReport(s, risks)
  assert.equal(r.assigned, 6)
  assert.equal(r.coverage, 50)
  assert.equal(s.avg, '60.0%')
  assert.equal(percent(r.weighted), '85.0%')
  assert.equal(r.high, 1)
  assert.equal(r.assessments.find((a) => a.task.id === 'lab').high, 1)
  assert(weightsValid(course.weights))
  for (const value of [
    null,
    { Lab: 120, Quiz: -20 },
    { Lab: 75 },
    { Other: 75.001, Quiz: 24.999 },
    { NotValid: 100 },
  ])
    assert(!weightsValid(value))
  const rows = reportRows(s, r, 'Full roster', true)
  assert(rows.every((row) => row.length === reportHeader.length))
  const assessments = rows.filter((row) => row[reportHeader.indexOf('Row type')] === 'Assessment')
  assert.deepEqual(
    assessments.map((row) => row.slice(-2)).sort(),
    [
      [10, 'quiz'],
      [10, 'exam'],
      [5, 'lab'],
    ].sort(),
  )
  assert(!JSON.stringify(rows).includes('@example.'))
  assert(
    csvText([[' +formula', 'a,"b"', '@formula']]).includes('"\' +formula","a,""b""","\'@formula"'),
  )
})

test('Overview preserves its course scope independently of previous Courses searches', () => {
  const params = new URLSearchParams('from=overview')
  const scope = { ids: ['bio'], match: 'any' }
  const visit = overviewCourseVisit(params, 's', scope)
  const old = { query: 'CS 301', term: 'Spring 2026', order: 'code' }
  const fresh = { query: '', term: '', order: 'default' }
  assert.ok(visit)
  assert.deepEqual(courseListOptions(old, visit), fresh)
  assert.deepEqual(courseListOptions(old, overviewCourseVisit(params, undefined, scope)), old)
  assert.deepEqual(
    courseListOptions(old, overviewCourseVisit(new URLSearchParams(), 's', scope)),
    old,
  )

  const options = { query: 'BIO', term: 'Fall 2026', order: 'name' }
  const saved = { visit, ...options }
  assert.deepEqual(courseListOptions(saved, visit), options)
  assert.deepEqual(courseListOptions(saved, overviewCourseVisit(params, 't', scope)), fresh)
  assert.deepEqual(courseListOptions(saved, overviewCourseVisit(params, 's', unrestricted)), fresh)
  assert.deepEqual(courseListOptions({ visit, query: {}, term: 4, order: 'invalid' }, visit), fresh)
})
