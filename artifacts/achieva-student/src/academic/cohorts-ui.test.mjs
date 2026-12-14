import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { activeWorkspace } from './course-records.ts'
import { circleAction } from './study-circles.ts'
import { currentNotice } from './workspace-sync.ts'
import { searchPage, searchResults } from './workspace-navigation.ts'
import { loadComponents } from './test-components.mjs'

// Render real controls with their normal context. Keep the modal inside
// the test render tree because the server renderer has no document body.
const loader = loadComponents({ 'App.tsx': 'Shell', 'Instructor.tsx': 'StudentEditor, Identity' })
const portal = registerHooks({
  resolve(name, ctx, next) {
    if (name === 'react-dom' && ctx.parentURL?.endsWith('/workspace.tsx'))
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const createPortal = node => node',
      }
    return next(name, ctx)
  },
})
const { Context } = await import('./workspace.tsx')
const { Shell } = await import('../App.tsx')
const { StudentEditor, Identity } = await import('./Instructor.tsx')
const { Cohorts } = await import('./Courses.tsx')
portal.deregister()
loader.deregister()

function fixture() {
  const course = {
    id: 'a',
    name: 'Algorithms',
    code: 'CS 301',
    section: '01',
    semester: 'Fall',
    year: 2026,
  }
  const student = {
    id: 'self',
    demo: true,
    name: 'Maya Patel',
    email: 'maya@example.org',
    year: 'Year 1',
    courseIds: ['a', 'b'],
  }
  const peer = { ...student, id: 'peer', name: 'Renée 𠮷田', email: 'renee@example.org' }
  const catalog = {
    courses: [course, { ...course, id: 'b', section: '01 A' }],
    students: [student, peer, { ...student, id: 'private', name: 'Private Record', demo: false }],
    tasks: [],
    plans: [],
    reminders: [],
    grades: [],
    completed: {},
    dismissed: [],
    preferences: { 'self:circle:a': 'yes', 'peer:circle:a': 'yes', 'private:circle:a': 'yes' },
  }
  return {
    student,
    catalog,
    data: activeWorkspace(catalog),
    courseId: 'all',
    risks: [],
    mail: [],
    profile: { role: 'instructor' },
    view: 'student',
    scope: { ids: [], match: 'any' },
    busy: false,
  }
}
function render(value, component = Cohorts, props = {}) {
  return renderToStaticMarkup(
    createElement(Context.Provider, { value }, createElement(component, props)),
  )
}

test('section controls, receipts, counts and membership badges agree in a sample preview', () => {
  const w = fixture()
  const html = render(w)
  assert.match(html, /Only sample classmates/)
  assert.match(html, /Renée 𠮷\./)
  assert.doesNotMatch(html, /@|Private|𠮷田|\uFFFD/)
  assert.match(html, /Section 01 · Fall 2026 · 2 members/)
  assert.match(html, /Section 01 A · Fall 2026 · 0 members/)
  for (const c of w.data.courses) {
    const joined = c.id === 'a'
    const label = 'Algorithms study circle · CS 301 · Section ' + c.section + ' · Fall 2026'
    assert.ok(html.includes('aria-label="' + (joined ? 'Leave ' : 'Join ') + label + '"'))
    assert.equal(circleAction(c, joined).confirmation, (joined ? 'Left ' : 'Joined ') + label)
  }
  assert.match(html, /Section 01 · Fall 2026<\/span><span class="circleShared">In your circle/)
  assert.equal(html.split('In your circle').length, 2)
  w.scope.ids = ['b']
  assert.doesNotMatch(render(w), /In your circle|Leave Algorithms/)
  w.student = w.data.students[2]
  assert.match(render(w), /instructor preview includes all classmates/)
})

test('empty enrollments explain how circles become available and omit actions', () => {
  const w = fixture()
  w.data.courses = []
  for (const role of ['instructor', 'student']) {
    w.profile.role = role
    const html = render(w)
    assert.match(html, /No active courses.*enrolls you.*restores/)
    assert.doesNotMatch(html, /Join|Leave|<button|<input|No matching/)
  }
})

test('sample name editor describes what classmates see, and roster initials are whole', (t) => {
  globalThis.document = { body: {} }
  t.after(() => {
    delete globalThis.document
  })
  const w = fixture()
  w.view = 'instructor'
  const original = w.data.students[1]
  const html = render(w, StudentEditor, { original, search: '' })
  assert.match(html, /aria-describedby="sampleNameVisibility"/)
  assert.match(
    html,
    /id="sampleNameVisibility".*Classmates.*<strong>Renée 𠮷\.<\/strong> in Cohorts/,
  )
  assert.match(render(w, Identity, { student: original }), />R𠮷<\/span>/)
  assert.doesNotMatch(
    render(w, StudentEditor, { original: w.data.students[2], search: '' }),
    /sampleNameVisibility/,
  )
})

test('both preview controls lock during a save and resume when idle', () => {
  const w = fixture()
  for (const busy of [false, true, false]) {
    const html = render({ ...w, busy }, Shell, { route: '/cohorts', visit: 0 })
    assert.equal(/<select[^>]*aria-label="View as student"[^>]*disabled/.test(html), busy)
    assert.equal(/<button[^>]*disabled[^>]*>Exit student view/.test(html), busy)
    assert.ok(html.includes('View as student') && html.includes('Exit student view'))
    assert.equal(html.includes('role="status">Saving changes'), busy)
  }
  w.profile.role = 'student'
  assert.doesNotMatch(
    render(w, Shell, { route: '/cohorts', visit: 0 }),
    /View as student|Exit student view/,
  )
})

test('membership confirmations expire on a learner switch, exit or new revision', () => {
  const notice = { text: 'Left Algorithms study circle', version: 10, studentId: 'self' }
  assert.equal(currentNotice(notice, 10, 'self'), notice.text)
  assert.equal(currentNotice(notice, 10, 'peer'), '')
  assert.equal(currentNotice(notice, 10), '')
  assert.equal(currentNotice(notice, 11, 'self'), '')
  assert.equal(currentNotice('Save failed', 11, 'self'), 'Save failed')
})

test('navigation search resolves both the tab and heading to Cohorts', () => {
  const pages = [searchPage('/courses', 'Courses'), searchPage('/cohorts', 'Cohorts')]
  for (const query of ['Cohorts', 'Study circles', '  STUDY   Circles  ', 'study circle']) {
    assert.deepEqual(
      searchResults(pages, query, 20).shown.map((p) => p.url),
      ['/cohorts'],
    )
  }
  assert.equal(searchResults(pages.slice(0, 1), 'Study circles', 20).total, 0)
})
