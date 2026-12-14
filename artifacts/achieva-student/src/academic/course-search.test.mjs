import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { taskResults, checklistDefaults } from './checklist.ts'
import { displayCourses, matchesCourseQuery } from './course-identity.ts'
import { courseMatches } from './course-list.ts'
import { activeWorkspace } from './course-records.ts'
import { signalTaskLabels } from './signal-task-labels.ts'
import { isAssigned } from './types.ts'
import { searchResults, searchTask, taskTerms } from './workspace-navigation.ts'

// Resolve the same extensionless server imports as the Student API tests.
const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { studentData } = await import('../../server/student-access.ts')
hooks.deregister()

const first = {
  id: 'a',
  code: 'CS 301',
  name: 'Algorithms',
  section: '01',
  instructor: 'Lee',
  room: 'Hall 2',
}
const second = { ...first, id: 'b', section: '02' }
const now = Date.parse('2026-12-01T15:00:00Z')
const task = (id, courseId, title) => ({
  id,
  courseId,
  title,
  kind: 'Quiz',
  due: new Date(now + 86400000).toISOString(),
  maxPoints: 20,
})

// Use the actual checklist, student signal search fields and workspace task entries.
function checkTasks(courses, tasks, query, expected) {
  const byId = new Map(courses.map((c) => [c.id, c]))
  const labels = signalTaskLabels(tasks, courses, true)
  const checklist = taskResults(tasks, { ...checklistDefaults, query }, now, byId, new Map(), false)
  const signals = tasks.filter((t) => {
    const c = byId.get(t.courseId)
    const fields = [t.kind, labels(t).course, c.name].join(' ')
    const { keywords } = searchTask(t, tasks, fields)
    return matchesCourseQuery(c, taskTerms(query), keywords, taskTerms(t.title))
  })
  const entries = tasks.map((t) => {
    const course = byId.get(t.courseId)
    return { id: t.id, course, ...searchTask(t, tasks, course.code) }
  })
  const result = searchResults(entries, query, 20)
  assert.equal(result.total, expected.length, query)
  for (const [view, rows] of Object.entries({ checklist, signals, workspace: result.shown })) {
    assert.deepEqual(rows.map((r) => r.id).sort(), [...expected].sort(), view + ' / ' + query)
  }
}

test('a pasted course label searches the stored section, with or without a visible sibling', () => {
  const other = { ...first, id: 'long', code: 'CS 3010' }
  for (const courses of [[first], displayCourses([first, second, other])]) {
    const entries = courses.map((course) => ({ course, label: course.code + ' · ' + course.name }))
    const tasks = courses.map((c) => task(c.id, c.id, 'Graph theory'))
    for (const q of ['CS 301 Section 01', 'CS 301 · Section 01', '  cs301  ·  sec  001  ']) {
      assert.deepEqual(
        courses.filter((c) => courseMatches(c, q)),
        [courses[0]],
      )
      assert.deepEqual(searchResults(entries, q, 20).shown, [entries[0]])
      checkTasks(courses, tasks, q, ['a'])
    }
    checkTasks(courses, tasks, 'CS 301 Section 01 Section 02', [])
  }
})

test('qualified searches distinguish department and catalog number even inside longer codes', () => {
  const courses = displayCourses(
    ['CS 301', 'CS 1301', 'CS 3010', 'CSE 301', 'MCS 301'].map((code) => ({
      ...first, id: code, code, semester: 'Fall', year: 2026,
    })),
  )
  const tasks = courses.map((c) => task(c.id, c.id, 'Section 2 reading'))
  for (const course of courses) {
    for (const q of [course.code, course.code.replaceAll(' · ', ' '), course.id + ' Fall 2026']) {
      assert.deepEqual(courses.filter((other) => courseMatches(other, q)), [course])
      checkTasks(courses, tasks, q, [course.id])
      checkTasks(courses, tasks, 'Section 2 reading · ' + q, [course.id])
    }
  }
})

test('spaced section suffixes cannot be supplied by a room, title or course name', () => {
  const courses = displayCourses(
    ['01', '01 A', '01 B', '01 2', 'A', 'A 1'].map((section) => ({
      ...first, id: section, section, name: 'Algorithms', semester: 'Fall', year: 2026,
    })),
  )
  const tasks = courses.map((c) => task(c.id, c.id, 'Assignment B 2'))
  for (const c of courses) {
    for (const q of [c.code, c.code.replaceAll(' · ', ' '), 'CS301 sec ' + c.section]) {
      assert.deepEqual(courses.filter((other) => courseMatches(other, q)), [c])
      checkTasks(courses, tasks, q, [c.id])
    }
  }
  checkTasks(courses, tasks, 'CS 301 · Section 01 · Fall 2026 · Assignment B 2', ['01'])
  checkTasks(courses, tasks, 'CS 301 · Section 01 · Fall 2027', [])
})

test('mixed section labels and semesters remain distinct from words in a sibling task', () => {
  const fall = { ...first, section: 'Honors 01', semester: 'Fall', year: 2026 }
  const spring = { ...fall, id: 'spring', semester: 'Spring', year: 2027 }
  const courses = displayCourses([fall, spring, second, { ...first, id: 'lab', section: 'A 1' }])
  const tasks = [
    task('one', 'a', 'Graph theory'),
    task('later', 'spring', 'Fall 2026'),
    task('other', 'b', 'Section Honors 01'),
    task('lab', 'lab', 'Lab review'),
  ]
  for (const q of [courses[0].code, 'CS 301 Section Honors 01 Fall 2026']) {
    assert.deepEqual(
      courses.filter((c) => courseMatches(c, q)),
      [courses[0]],
    )
    checkTasks(courses, tasks, q, ['one'])
  }
  checkTasks(courses, tasks, 'CS 301 · Section Honors 01', ['one', 'later'])
  checkTasks(courses, tasks, 'CS 301 · Section A 1', ['lab'])
  checkTasks(courses, tasks, 'CS 301 Section A 2', [])
})

test('task titles containing Section or a semester remain literal, including copied labels', () => {
  const courses = displayCourses([first, second])
  for (const title of [
    'Section quiz',
    'Section 2 reading',
    'Problem Set Section 2.4',
    'Course review Fall 2025',
  ]) {
    const tasks = [task('target', 'a', title), task('other', 'b', 'Quiz review')]
    checkTasks(courses, tasks, title, ['target'])
    checkTasks(courses, tasks, title + ' · ' + courses[0].code, ['target'])
    checkTasks(courses, tasks, courses[0].code + ' · ' + title, ['target'])
    checkTasks(courses, tasks, courses[1].code + ' · ' + title, [])
  }
  const course = { ...first, code: 'SEC 101', name: 'Seminar Fall 2025' }
  assert(courseMatches(course, course.name))
  assert(courseMatches(course, 'SEC 101 · Section 01 · Seminar Fall 2025'))
  checkTasks([course], [task('target', 'a', 'Section quiz')], 'Section quiz · SEC 101', ['target'])
})

test('preview and Student sign-in exclude archived, unassigned and pre-enrollment work', () => {
  const student = {
    id: 's',
    demo: true,
    courseIds: ['a', 'old'],
    enrolledAt: { a: new Date(now).toISOString() },
  }
  const data = {
    students: [student],
    courses: [first, second, { ...first, id: 'old', archived: true, section: '03' }],
    tasks: [
      task('target', 'a', 'Read Section 2'),
      task('sibling', 'b', 'Restricted'),
      task('archived', 'old', 'Archived'),
      { ...task('earlier', 'a', 'Earlier'), due: new Date(now - 1).toISOString() },
    ],
    grades: [],
    plans: [],
    reminders: [],
    completed: {},
    dismissed: [],
    preferences: {},
  }
  const preview = activeWorkspace(data)
  const signedIn = activeWorkspace(studentData(data, student.id))
  assert.deepEqual(
    signedIn.tasks.map((t) => t.id),
    ['target'],
  )
  assert.deepEqual(
    signedIn.courses.map((c) => c.id),
    ['a'],
  )
  for (const view of [preview, signedIn]) {
    const visible = view.tasks.filter((t) => isAssigned(student, t))
    checkTasks(view.courses, visible, 'CS 301 · Section 01', ['target'])
    checkTasks(view.courses, visible, 'Read Section 2', ['target'])
    for (const q of ['CS 301 Section 02', 'Section 03', 'Restricted', 'Archived', 'Earlier'])
      checkTasks(view.courses, visible, q, [])
  }
})
