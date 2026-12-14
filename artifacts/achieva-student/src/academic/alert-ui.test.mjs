import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { alertVisit, restoredFilter, studentBell } from './alert-navigation.ts'
import { activeWorkspace } from './course-records.ts'
import { changeEnrollment } from './enrollment.ts'
import { sessionWhen } from './planner-time.ts'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents({
  'App.tsx': 'Shell',
  'Planner.tsx': 'EditItem, AlertPage',
  'Instructor.tsx': 'StudentEditor',
})
const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name === 'react-dom' && ctx.parentURL?.endsWith('/workspace.tsx'))
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const createPortal = node => node',
      }
    if (ctx.parentURL?.endsWith('.ts') && name.startsWith('.') && !name.endsWith('.ts'))
      name += '.ts'
    return next(name, ctx)
  },
})
const { studentData } = await import('../../server/student-access.ts')
const { Context } = await import('./workspace.tsx')
const { Shell } = await import('../App.tsx')
const { StudentEditor } = await import('./Instructor.tsx')
const { SectionRoster } = await import('./SectionRoster.tsx')
const { Alerts, EditItem, AlertPage } = await import('./Planner.tsx')
hooks.deregister()
loader.deregister()

const now = Date.parse('2026-12-14T15:00Z')
const time = (minutes = 0) => new Date(now + minutes * 60000).toISOString()
const sid = 'self'
const personal = { id: 'personal', studentId: sid, at: time(-2), title: 'Bring notes', read: false }
const task = {
  id: 'current-123456',
  title: 'Quiz',
  kind: 'Quiz',
  maxPoints: 20,
  courseId: 'a',
  due: time(),
}
const course = {
  id: 'a',
  code: 'CS 301',
  name: 'Algorithms',
  section: '01',
  semester: 'Fall',
  year: 2026,
}
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  globalThis.window = { location: { search: '' } }
  globalThis.document = { body: {} }
  globalThis.history = { state: {} }
  t.after(() => {
    delete globalThis.history
    delete globalThis.document
    delete globalThis.window
  })
  return {
    students: [
      {
        id: sid,
        name: 'Student Test',
        year: 'Year 1',
        email: 'learner@example.org',
        demo: true,
        courseIds: ['a', 'b'],
      },
    ],
    courses: [course, { ...course, id: 'b', section: '02' }],
    tasks: [],
    grades: [],
    plans: [],
    reminders: [],
    completed: {},
    dismissed: [],
    preferences: {},
  }
}
function view(d, role = 'student', ids = []) {
  const catalog = role === 'student' ? studentData(d, sid) : d
  return {
    view: 'student',
    profile: { role, studentId: role === 'student' ? sid : '', expiresAt: now + 10000 },
    student: catalog.students[0],
    catalog,
    data: activeWorkspace(catalog),
    scope: { ids, match: 'any' },
    risks: [],
    mail: [],
    busy: false,
  }
}
function render(w, component = Alerts, props = {}) {
  return renderToStaticMarkup(
    createElement(Context.Provider, { value: w }, createElement(component, props)),
  )
}
function edit(w, item, remove = false) {
  return render(w, EditItem, { student: w.student, editor: { type: 'reminder', item, remove } })
}
test('bell, restored filters and bulk scope agree for both profiles including task-only and personal alerts', (t) => {
  const d = fixture(t)
  d.tasks = [{ ...task, due: time(6000) }]
  d.reminders = [
    personal,
    { ...personal, id: 'old', title: 'Legacy', taskId: task.id },
    { ...personal, id: 'next', title: 'Later', at: time(1) },
    { ...personal, id: 'read', read: true, title: 'Already read' },
  ]
  for (const role of ['student', 'instructor']) {
    for (const [ids, count] of [
      [[], 2],
      [['a'], 2],
      [['b'], 1],
    ]) {
      const w = view(d, role, ids)
      for (const filter of ['Read', 'Scheduled', 'Unread', 'All']) {
        history.state.alertStatus = alertVisit(w.profile, sid, filter)
        const html = render(w, Shell, { route: '/alerts', visit: 1 })
        assert.ok(html.includes('aria-label="Student alerts, ' + count + ' unread"'))
        assert.ok(html.includes('aria-pressed="true">' + filter))
        assert.ok(html.includes('aria-describedby="alert-read-scope"'))
        assert.ok(
          html.includes(
            'Marks ' +
              count +
              ' unread alert' +
              (count === 1 ? '' : 's') +
              ' across ' +
              (ids.length ? 'the selected courses' : 'all courses') +
              ' and personal reminders.',
          ),
        )
        assert.equal(html.includes('Switch to Unread'), filter === 'Scheduled' || filter === 'Read')
        assert.equal(
          html.includes('<strong>Legacy</strong>'),
          ids[0] !== 'b' && (filter === 'All' || filter === 'Unread'),
        )
        assert.equal(
          html.includes('<strong>Later</strong>'),
          filter === 'All' || filter === 'Scheduled',
        )
      }
    }
  }
  d.reminders = [{ ...personal, at: time(1) }]
  const html = render(view(d), Shell, { route: '/alerts', visit: 0 })
  assert.match(html, /Student alerts, 0 unread/)
  assert.match(html, /aria-describedby="alert-read-scope" disabled/)
  assert.equal(studentBell(0).mode, 'alerts-all')
  assert.equal(studentBell(2).mode, 'alerts-unread')
})

test('a history entry belongs to one learner, role and session', () => {
  const profile = { role: 'instructor', expiresAt: now + 1000 }
  const visit = alertVisit(profile, sid, 'Scheduled')
  assert.equal(restoredFilter(structuredClone(visit), profile, sid), 'Scheduled')
  assert.equal(restoredFilter(visit, profile, 'other'), 'All')
  assert.equal(restoredFilter(visit, { ...profile, role: 'student' }, sid), 'All')
  assert.equal(restoredFilter(visit, { ...profile, expiresAt: now + 1 }, sid), 'All')
  assert.equal(restoredFilter({ ...visit, filter: 'unknown' }, profile, sid), 'All')
})

test('identical reminders for different tasks have distinct visible references and control labels', (t) => {
  const d = fixture(t)
  d.tasks = [task, { ...task, id: 'lab', title: 'Lab' }]
  d.reminders = d.tasks.map((entry, i) => ({
    ...personal,
    courseId: 'a',
    taskId: entry.id,
    id: 'row' + i + '123456',
  }))
  for (const role of ['student', 'instructor']) {
    const w = view(d, role)
    const html = render(w)
    for (const [i, r] of d.reminders.entries()) {
      const ref = 'Ref ' + i + '123456'
      assert.ok(html.includes(ref + ' · ' + d.tasks[i].title + '</small>'))
      for (const verb of ['Edit', 'Delete', 'Mark'])
        assert.ok(html.match(new RegExp('aria-label="' + verb + ' Bring notes[^"]*' + ref)))
      assert.ok(edit(w, r, true).includes(ref))
    }
  }
})

test('late enrollment and a transfer preserve the visible reference and update the section in both profiles', (t) => {
  const d = fixture(t)
  d.students[0].courseIds = ['a']
  d.students[0].enrolledAt = { a: time(-10) }
  d.tasks = [
    { ...task, id: 'hidden-123456', due: time(-30) },
    task,
    { ...task, id: 'new', courseId: 'b' },
  ]
  for (const section of ['01', '02']) {
    if (section === '02') {
      changeEnrollment(d, 'b', [sid], [], false, time(-10))
      changeEnrollment(d, 'a', [], [sid], false, time(-10))
    }
    const previews = ['instructor', 'student'].map((role) => {
      const html = render(view(d, role))
      assert.doesNotMatch(html, /hidden-123456|Ref n-123456/)
      const labels = html.match(/aria-label="Make a plan for [^"]+"/g)
      assert.equal(labels.length, 1)
      assert.ok(labels[0].includes('CS 301 · Section ' + section + ' · Fall 2026'))
      assert.equal(labels[0].includes('Ref t-123456'), section === '01')
      return labels
    })
    assert.deepEqual(previews[0], previews[1])
  }
})

test('overdue High alerts keep the local deadline and link to their risk and plan', (t) => {
  const d = fixture(t)
  d.tasks = [task]
  const w = view(d)
  w.risks = [{ studentId: sid, taskId: task.id, level: 'High' }]
  const html = render(w)
  assert.match(html, /High risk · Demo estimate · Overdue/)
  assert.ok(html.includes('Due ' + sessionWhen(task.due)))
  assert.match(html, /View risk for Quiz · CS 301/)
  assert.match(html, /Make a plan for Quiz · CS 301/)
})

test('alert types, linked deletion and past-time warnings agree with the saved records', (t) => {
  const d = fixture(t)
  d.tasks = [task]
  const link = { ...personal, id: 'plan-one', courseId: 'a', taskId: task.id }
  d.plans = [
    {
      id: 'one',
      title: 'Lunch revision',
      courseId: 'a',
      studentId: sid,
      taskId: task.id,
      start: time(20),
      minutes: 45,
      done: false,
    },
  ]
  d.reminders = [
    link,
    personal,
    { ...personal, id: 'task', courseId: 'a', taskId: task.id },
    { ...personal, id: 'course', courseId: 'a' },
  ]
  for (const role of ['student', 'instructor']) {
    const w = view(d, role)
    const list = render(w)
    for (const kind of [
      'Study plan reminder',
      'Personal alert',
      'Course reminder',
      'Task reminder',
    ])
      assert.ok(list.includes(kind))
    const confirm = edit(w, link, true)
    assert.match(confirm, /Linked study plan · Lunch revision/)
    assert.match(confirm, /Only the reminder will be deleted/)
    assert.match(confirm, /Linked task · Quiz/)
    assert.doesNotMatch(edit(w, personal, true), /Linked study plan|Linked task/)
    assert.match(edit(w, personal), /unread immediately after saving/)
    assert.match(edit(w, { ...personal, read: true }), /It will stay read/)
    assert.doesNotMatch(edit(w, { ...personal, at: time(1) }), /time has passed/)
    assert.match(edit(w, { ...link, at: time() }), /This alert is set for the deadline/)
  }
})

// Drive the same handlers that the instructor uses before the confirmation screen.
function find(node, match) {
  if (!node?.props) return
  if (match(node)) return node.props
  for (const child of [node.props.children].flat(Infinity)) {
    const props = find(child, match)
    if (props) return props
  }
}
test('both enrollment dialogs distinguish linked reminders from personal reminders', (t) => {
  const w = view(fixture(t), 'instructor')
  w.view = 'instructor'
  for (const roster of [false, true]) {
    function Review() {
      const [step, next] = useState(0)
      const form = roster
        ? SectionRoster({ course, filtered: false })
        : StudentEditor({ original: w.student, search: '' })
      if (roster && step === 0) find(form, (n) => n.type === 'button').onClick()
      else if (step === Number(roster))
        find(form, (n) => n.props.type === 'checkbox' && n.props.checked).onChange({
          target: { checked: false },
        })
      else if (roster && step === 2)
        find(form, (n) => n.props.className === 'btn primary').onClick()
      else return form
      next(step + 1)
      return null
    }
    const html = render(w, Review)
    assert.match(html, /Reminders linked to .*tasks or plans are removed/)
    assert.match(html, /personal reminders without a course are kept/i)
  }
})

test('Mark all read changes exactly the count shown from a Scheduled view', (t) => {
  const d = fixture(t)
  d.tasks = [{ ...task, due: time(6000) }]
  d.reminders = [
    personal,
    { ...personal, id: 'scheduled', at: time(5) },
    { ...personal, id: 'legacy', taskId: task.id },
    { ...personal, id: 'unselected', courseId: 'b' },
  ]
  for (const role of ['student', 'instructor']) {
    const w = view(d, role, ['a'])
    const after = structuredClone(w.catalog)
    w.save = (fn) => fn(after)
    history.state.alertStatus = alertVisit(w.profile, sid, 'Scheduled')
    let mark
    function Probe() {
      const page = AlertPage({ student: w.student })
      mark = find(page, (n) => n.props['aria-describedby'] === 'alert-read-scope')
      return page
    }
    assert.match(render(w, Probe), /Marks 2 unread alerts/)
    mark.onClick()
    assert.deepEqual(
      after.reminders.filter((r) => r.read).map((r) => r.id),
      ['personal', 'legacy'],
    )
    assert.deepEqual(after.dismissed, [])
  }
})

test('the editor keeps a read offset timestamp when renaming and supplies the original draft ID', async (t) => {
  const d = fixture(t)
  const item = { ...personal, read: true, at: '2026-12-14T09:58:00-05:00' }
  d.reminders = [item]
  for (const role of ['student', 'instructor']) {
    const w = view(d, role)
    const after = structuredClone(w.catalog)
    let submit, draft
    w.save = (fn, message, descriptor) => {
      fn(after)
      draft = descriptor
      return true
    }
    function Probe() {
      const form = EditItem({
        student: w.student,
        editor: { type: 'reminder', item },
        close: () => {},
      })
      const title = find(form, (n) => n.type === 'input' && n.props['data-initial-focus'])
      if (title.value === personal.title) title.onChange({ target: { value: 'Renamed' } })
      submit = find(form, (n) => n.type === 'form').onSubmit
      return null
    }
    render(w, Probe)
    await submit({ preventDefault() {} })
    assert.equal(after.reminders[0].read, true)
    assert.equal(after.reminders[0].title, 'Renamed')
    assert.equal(Date.parse(after.reminders[0].at), Date.parse(item.at))
    assert.equal(draft.saveId, item.id)
    assert.equal(draft.itemId, item.id)
    assert.equal(draft.editor, 'reminder')
  }
})
