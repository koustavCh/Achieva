import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { activeWorkspace } from './course-records.ts'
import { changeEnrollment } from './enrollment.ts'
import { riskSnapshot } from './risk-reads.ts'
import { taskDescription } from './task-details.ts'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents()
const resolver = registerHooks({
  resolve(name, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && name.startsWith('.') && !name.endsWith('.ts'))
      name += '.ts'
    return next(name, ctx)
  },
})
const { studentData } = await import('../../server/student-access.ts')
const { Context } = await import('./workspace.tsx')
const { Overview } = await import('./Overview.tsx')
const { Planner, Alerts } = await import('./Planner.tsx')
const { Courses, Workload, Cohorts } = await import('./Courses.tsx')
const { Signals } = await import('./Signals.tsx')
resolver.deregister()
loader.deregister()

const now = Date.parse('2026-11-01T06:00:00Z')
const at = (minutes) => new Date(now + minutes * 60000).toISOString()
const sid = 'learner'
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  globalThis.history = { state: {} }
  globalThis.window = { history, location: new URL('https://example.invalid/') }
  globalThis.location = window.location
  t.after(() => {
    delete globalThis.history
    delete globalThis.window
    delete globalThis.location
  })
  const course = {
    code: 'CS 301',
    name: 'Algorithms',
    instructor: 'Lee',
    room: 'Hall 2',
    color: 'purple',
  }
  const learner = {
    id: sid,
    name: 'Sam Lee',
    email: 'sam@example.org',
    demo: true,
    courseIds: ['a'],
  }
  const task = { title: 'Lab', kind: 'Lab', maxPoints: 20, due: at(30) }
  return {
    students: [learner, { ...learner, id: 'other', email: 'other@example.org', courseIds: ['b'] }],
    courses: [
      { ...course, id: 'a', section: '01' },
      { ...course, id: 'b', section: '02' },
      { ...course, id: 'c', section: '03', name: 'Restricted' },
    ],
    tasks: [
      { ...task, id: 'first', courseId: 'a' },
      { ...task, id: 'private', courseId: 'c', title: 'Restricted' },
      { ...task, id: 'prior', courseId: 'b', title: 'Quiz', due: at(-1440) },
      { ...task, id: 'quiz', courseId: 'b', title: 'Quiz' },
      // The two occurrences of 1:30 AM in New York straddle enrollment.
      { ...task, id: 'hidden-a123456', courseId: 'b', due: at(-30) },
      { ...task, id: 'visible-b123456', courseId: 'b' },
      { ...task, id: 'visible-x334455', courseId: 'b' },
    ],
    plans: [],
    reminders: [],
    grades: [],
    completed: {},
    dismissed: [],
    preferences: {},
  }
}
function view(catalog, role, ids) {
  const student = catalog.students.find((s) => s.id === sid)
  const snapshot = riskSnapshot(catalog, now)
  return {
    catalog,
    student,
    view: 'student',
    busy: false,
    scope: { ids, match: 'any' },
    profile: { role, studentId: role === 'student' ? sid : '', expiresAt: now + 60000 },
    data: activeWorkspace(snapshot.data, student),
    risks: snapshot.risks,
    mail: [],
  }
}
const render = (value, page) =>
  renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(page)))

test('all seven student pages show the same sections and assignment labels throughout a transfer', (t) => {
  const data = fixture(t)
  function compare(ids = []) {
    const before = structuredClone(data)
    const preview = view(data, 'instructor', ids)
    const student = view(studentData(data, sid), 'student', ids)
    assert.deepEqual(preview.data.tasks, student.data.tasks)
    assert.deepEqual(preview.data.courses, student.data.courses)
    assert.equal(preview.data.students.length, 2)
    assert.equal(student.data.students.length, 1)
    for (const page of [Overview, Planner, Signals, Courses, Workload, Cohorts, Alerts]) {
      const actual = render(student, page)
      assert.doesNotMatch(actual, /Restricted|hidden-a123456|other@example.org|Section 03/)
      const expected = render(preview, page)
      // The login greets the fixed account. Preview greets this roster record.
      // Check both names explicitly and compare every other rendered byte.
      if (page === Overview) {
        const login = '<h1>Welcome, Maya</h1>'
        const roster = '<h1>Welcome, Sam</h1>'
        assert.ok(expected.includes(roster))
        assert.ok(actual.includes(login))
        assert.equal(expected.replace(roster, login), actual, page.name + ' ' + ids.join())
      } else assert.equal(expected, actual, page.name + ' ' + ids.join())
    }
    assert.deepEqual(data, before)
    return preview
  }
  const first = compare(['a'])
  assert.match(render(first, Workload), /CS 301 · Section 01/)
  changeEnrollment(data, 'b', [sid], [], false, at(0))
  const both = compare()
  assert.match(render(both, Planner), /CS 301 · Section 02/)
  compare(['b'])
  changeEnrollment(data, 'a', [], [sid], false, at(0))
  const moved = compare()
  assert.doesNotMatch(render(moved, Planner), /Section 01/)
  assert.match(render(moved, Workload), /CS 301 · Section 02/)
  data.courses[1].archived = true
  const empty = compare()
  assert.deepEqual(empty.data.courses, [])
  delete data.courses[1].archived
  compare()
})

test('hidden siblings do not add date and point details or shorten a public reference', (t) => {
  const data = fixture(t)
  changeEnrollment(data, 'b', [sid], [], false, at(0))
  const preview = view(data, 'instructor', ['b'])
  const instructor = activeWorkspace(data)
  assert.ok(instructor.tasks.some((task) => task.id === 'hidden-a123456'))
  assert.ok(!instructor.tasks.some((task) => task.displayRef))
  for (const t of preview.data.tasks.filter((task) => task.id.startsWith('visible-'))) {
    const source = data.tasks.find((task) => task.id === t.id)
    assert.equal(taskDescription(t, preview.data.tasks), taskDescription(source, data.tasks))
  }
  location.search = '?course=b'
  for (const page of [Planner, Signals, Alerts, Courses]) {
    const html = render(preview, page)
    assert.match(html, /Ref b123456/)
    assert.match(html, /Ref 334455/)
    assert.doesNotMatch(html, /Ref a123456/)
  }
  assert.match(render(preview, Courses), /aria-label="Mark Quiz complete"/)
})
