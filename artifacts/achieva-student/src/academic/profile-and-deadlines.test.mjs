import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents({ 'App.tsx': 'Shell' })
const { Context } = await import('./workspace.tsx')
const { calculateRisks } = await import('./risk.ts')
const { Shell } = await import('../App.tsx')
const { Planner, Alerts } = await import('./Planner.tsx')
const { Overview } = await import('./Overview.tsx')
const { Gradebook } = await import('./Instructor.tsx')
const { MailTemplateEditor } = await import('./MailTemplateEditor.tsx')
loader.deregister()

const first = '2027-11-07T05:30:00Z'
const second = '2027-11-07T06:30:00Z'
function fixture(t) {
  const tz = process.env.TZ
  process.env.TZ = 'America/New_York'
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-11-07T04:10Z') })
  globalThis.location = new URL('https://local.invalid/?view=day&date=2027-11-07')
  globalThis.window = { location }
  globalThis.history = { state: {} }
  globalThis.sessionStorage = { getItem: () => null }
  t.after(() => {
    for (const key of ['location', 'window', 'sessionStorage', 'history']) delete globalThis[key]
    if (tz === undefined) delete process.env.TZ
    else process.env.TZ = tz
  })
  const student = {
    id: 'learner',
    name: 'Avery Rivera',
    courseIds: ['a'],
    email: 'test@example.org',
  }
  const course = {
    id: 'a',
    code: 'CS 301',
    name: 'Algorithms',
    section: '01',
    semester: 'Fall',
    year: 2027,
  }
  const task = {
    id: 't1',
    courseId: 'a',
    title: 'Final project',
    kind: 'Project',
    due: first,
    maxPoints: 100,
  }
  const data = {
    students: [student],
    courses: [course],
    tasks: [task],
    plans: [],
    grades: [],
    reminders: [],
    completed: {},
    dismissed: [],
    preferences: {},
  }
  const render = (page, role = 'student', view = role) => {
    const value = {
      data,
      catalog: data,
      view,
      profile: { role },
      risks: calculateRisks(data),
      mail: [],
      busy: false,
      scope: { ids: [], match: 'any' },
      student: view === 'student' ? student : undefined,
    }
    return renderToStaticMarkup(
      createElement(
        Context.Provider,
        { value },
        createElement(page, { route: '/', visit: 1, logout() {} }),
      ),
    )
  }
  return { data, student, course, task, render }
}

test('email task choices distinguish terms, due years and repeated local deadlines', (t) => {
  const { data, task, course, render } = fixture(t)
  data.courses.push({ ...course, id: 'b', semester: 'Spring' })
  data.tasks.push(
    { ...task, id: 't2', courseId: 'b' },
    { ...task, id: 't3', due: '2028-11-07T06:30:00Z' },
    { ...task, id: 't4', due: second },
  )
  const html = render(() => MailTemplateEditor({ close() {} }).props.children, 'instructor')
  const options = [...html.matchAll(/<option [^>]*value="(t\d)"[^>]*>(.*?)<\/option>/g)]
  assert.deepEqual(
    options.map((o) => o[1]),
    data.tasks.map((x) => x.id),
  )
  assert.equal(new Set(options.map((o) => o[2])).size, 4)
  assert.match(options[0][2], /Fall 2027.*2027, 1:30 AM EDT/)
  assert.match(options[1][2], /Spring 2027/)
  assert.match(options[2][2], /Fall 2027.*Nov 7, 2028/)
  assert.match(options[3][2], /Fall 2027.*2027, 1:30 AM EST/)
})

test('planner completion controls identify a session and a task sharing a title', (t) => {
  const { data, task, student, render } = fixture(t)
  for (const role of ['student', 'instructor'])
    for (const done of [false, true]) {
      for (const taskId of [task.id, undefined]) {
        data.plans = [
          {
            id: 'plan',
            studentId: student.id,
            title: task.title,
            taskId,
            courseId: task.courseId,
            start: first,
            minutes: 30,
            done,
          },
        ]
        data.completed[student.id] = done ? [task.id] : []
        const html = render(Planner, role, 'student')
        const labels = [
          ...html.matchAll(/<input[^>]*aria-label="((?:Complete|Reopen|Mark complete) [^"]+)"/g),
        ].map((m) => m[1])
        assert.equal(new Set(labels).size, labels.length)
        const prefix = (done ? 'Reopen ' : 'Complete ') + task.title
        assert.ok(labels.includes(prefix + ' · Study session'))
        assert.ok(labels.includes(prefix + ' · Task'))
        if (!done) assert.ok(labels.includes('Mark complete Final project · Task checklist'))
      }
    }
})

test('the two fall-back deadlines stay distinct in both overviews, gradebook, planner and alerts', (t) => {
  const { data, task, render } = fixture(t)
  for (const [due, zone] of [
    [first, 'EDT'],
    [second, 'EST'],
  ]) {
    data.tasks = [{ ...task, due }]
    for (const [page, role] of [
      [Overview, 'student'],
      [Overview, 'instructor'],
      [Gradebook, 'instructor'],
      [Planner, 'student'],
      [Alerts, 'student'],
    ]) {
      const text = render(page, role).replace(/<[^>]*>/g, ' ')
      const times = text.match(/1:30 AM/g) ?? []
      assert.ok(times.length >= (page === Planner ? 2 : 1), page.name)
      assert.equal(text.split('1:30 AM ' + zone).length - 1, times.length, page.name)
    }
    assert.equal(data.tasks[0].due, due)
  }
})

test('renaming the linked record preserves the Student greeting and actual instructor preview', (t) => {
  const { student, render } = fixture(t)
  for (const name of ['Avery Rivera', 'Kai Chen']) {
    student.name = name
    assert.match(render(Overview), /<h1>Welcome, Maya<\/h1>/)
    assert.ok(render(Overview, 'instructor', 'student').includes('Welcome, ' + name.split(' ')[0]))
    assert.equal(student.name, name)
  }
})

test('account menu accessible name includes role, visible name and preview context', (t) => {
  const { render } = fixture(t)
  for (const [role, view, menu, name] of [
    ['student', 'student', 'Student', 'Maya Patel'],
    ['instructor', 'instructor', 'Instructor', 'Prof Zheng'],
    ['instructor', 'student', 'Instructor, previewing student', 'Avery Rivera'],
  ]) {
    const html = render(Shell, role, view)
    const button = html.match(/<button[^>]*class="acRole".*?<\/button>/)?.[0]
    assert.ok(button)
    assert.match(button, /aria-labelledby="account-menu-label account-display-name"/)
    assert.ok(
      button.includes('<span id="account-menu-label" hidden="">Account menu, ' + menu + '</span>'),
    )
    assert.ok(button.includes('<b id="account-display-name">' + name + '</b>'))
    assert.equal(html.split('id="account-display-name"').length, 2)
    assert.equal(html.split('id="account-menu-label"').length, 2)
  }
})
