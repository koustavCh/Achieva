import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadComponents } from './test-components.mjs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sessionWhen } from './planner-time.ts'
import { taskDescription } from './task-details.ts'

const loader = loadComponents()
const { Context } = await import('./workspace.tsx')
const { Planner, Alerts } = await import('./Planner.tsx')
const { Overview } = await import('./Overview.tsx')
const { Workload } = await import('./Courses.tsx')
loader.deregister()

const student = { id: 'student', courseIds: ['bio'] }
const course = { id: 'bio', code: 'BIO 115', name: 'Biology' }
const due = '2026-12-14T14:00:00Z'
const tasks = ['a123456', 'b123456', 'c123456'].map((id, index) => ({
  id,
  title: 'Reading quiz',
  kind: 'Quiz',
  courseId: course.id,
  due,
  maxPoints: index === 2 ? 22 : 20,
}))
const plans = tasks.map((task) => ({
  studentId: student.id,
  id: 'study-' + task.id,
  taskId: task.id,
  courseId: course.id,
  title: 'Study for Reading quiz',
  start: due,
  minutes: 45,
  done: false,
}))

function render(page, completed = []) {
  const data = {
    students: [student],
    courses: [course],
    tasks,
    plans,
    reminders: plans.map((plan) => ({ ...plan, id: 'plan-' + plan.id, at: due, read: false })),
    grades: [],
    completed: { [student.id]: completed },
    dismissed: [],
  }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  return renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(page)))
}

test('planner and alert actions disambiguate assessments even after an identical task is completed', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(due) - 1 })
  globalThis.window = { location: { search: '' } }
  t.after(() => {
    delete globalThis.window
  })
  const planner = render(Planner)
  const inbox = render(Alerts)
  for (const task of tasks) {
    const detail = taskDescription(task, tasks)
    const key = task.title + ' · BIO 115 · ' + detail
    for (const action of [
      'Mark complete ',
      'Plan time for ',
      'Complete ',
      'Edit Study for ',
      'Delete Study for ',
    ]) {
      const suffix = action.includes('Study for')
        ? ' · ' + sessionWhen(due) + ' · 45 min"'
        : action === 'Complete '
          ? ' · Task"'
          : action === 'Mark complete '
            ? ' · Task checklist"'
            : '"'
      assert.ok(planner.includes('aria-label="' + action + key + suffix), action + key)
    }
    assert.ok(planner.includes('45 min · ' + task.title + ' · ' + detail + '</small>'))
    assert.ok(planner.includes('BIO 115 · Quiz · ' + detail + '</small>'))
    assert.ok(planner.includes('<small class="">' + detail + '</small>'))
    assert.ok(inbox.includes('aria-label="Make a plan for ' + key + '"'))
    assert.ok(inbox.includes('aria-label="Edit Study for ' + key + ' · ' + sessionWhen(due) + '"'))
  }
  t.mock.timers.tick(1)
  const atDeadline = render(Planner)
  for (const task of tasks) {
    const detail = taskDescription(task, tasks)
    assert.ok(atDeadline.includes('<small class="study-warn">Overdue · ' + detail + '</small>'))
  }
  const remaining = render(Planner, [tasks[0].id])
  assert.doesNotMatch(remaining, /aria-label="Mark complete Reading quiz[^"]*Ref a123456 · Task checklist"/)
  assert.match(remaining, /aria-label="Mark complete Reading quiz[^"]*Ref b123456 · Task checklist"/)
})

for (const role of ['student', 'instructor']) {
  test(
    role + ' distinguishes simultaneous study and alert actions even when titles overlap',
    (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.parse(due) })
      globalThis.window = { location: { search: '?view=all' } }
      t.after(() => {
        delete globalThis.window
      })
      const linked = ['Essay', 'Quiz'].map((title, i) => ({ ...tasks[i], title }))
      const data = {
        students: [student],
        courses: [course],
        // Two qualifying tasks have the same deadline and point value. Each
        // has a later namesake, so the displayed deadline alone is ambiguous.
        tasks: [
          ...linked,
          ...linked.map((task) => ({
            ...task,
            id: task.id + '-later',
            due: '2026-12-28T14:00:00Z',
          })),
        ],
        plans: plans.slice(0, 2).map((p) => ({ ...p, title: 'Read' })),
        reminders: linked.map((task) => ({
          id: 'alarm-' + task.id,
          studentId: student.id,
          title: 'Study Essay and Quiz',
          courseId: course.id,
          taskId: task.id,
          at: due,
          read: false,
        })),
        grades: [],
        completed: {},
        dismissed: [],
      }
      const value = {
        data,
        student,
        view: 'student',
        profile: { role },
        risks: [],
        scope: { ids: [], match: 'any' },
      }
      const labels = (page, title) => {
        const html = renderToStaticMarkup(
          createElement(Context.Provider, { value }, createElement(page)),
        )
        return Array.from(html.matchAll(/aria-label="([^"]+)"/g), (m) => m[1])
          .filter((s) => s.includes(' ' + title + ' · '))
          .sort()
      }
      for (const [page, title, verbs] of [
        [Planner, 'Read', ['Complete', 'Edit', 'Delete']],
        [Alerts, 'Study Essay and Quiz', ['Mark', 'Edit', 'Delete']],
      ]) {
        const names = labels(page, title)
        assert.equal(names.length, 6)
        assert.equal(new Set(names).size, 6)
        for (const verb of verbs)
          for (const task of linked)
            assert.ok(
              names.some((s) => s.startsWith(verb + ' ') && s.includes(' · Task ' + task.title)),
            )
        assert.ok(names.every((s) => s.split(course.code).length === 2))
        data.plans.reverse()
        data.reminders.reverse()
        assert.deepEqual(labels(page, title), names)
      }
    },
  )
}

test('recurring meetings use the saved course location on consecutive weeks', (t) => {
  const monday = new Date(2026, 11, 14, 8).getTime()
  t.mock.timers.enable({ apis: ['Date'], now: monday })
  globalThis.window = { location: { search: '' } }
  t.after(() => {
    delete globalThis.window
  })
  const course = { id: 'cs-301', code: 'CS 301', room: 'QA Hall 512' }
  const student = { id: 'learner', courseIds: [course.id] }
  const data = {
    students: [student],
    courses: [course],
    tasks: [],
    plans: [],
    reminders: [],
    grades: [],
    completed: {},
    dismissed: [],
  }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  const page = () =>
    renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(Planner)))
  for (let week = 0; week < 2; week++) {
    const html = page()
    assert.match(html, /QA Hall 512/)
    assert.doesNotMatch(html, /Science Hall 204|Life Sciences 110/)
    t.mock.timers.tick(7 * 86400000)
  }
  course.room = 'Online'
  assert.match(page(), /Online/)
  course.room = ''
  assert.match(page(), /Science Hall 204/)
})

function renderOverview(sessions, courseList, assignments, risks = []) {
  const learner = { ...student, name: 'Sample Learner', courseIds: courseList.map((c) => c.id) }
  const data = {
    students: [learner],
    courses: courseList,
    tasks: assignments,
    plans: sessions,
    grades: [],
    completed: {},
    reminders: [],
  }
  const value = { data, student: learner, view: 'student', risks, scope: { ids: [], match: 'any' } }
  return renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(Overview)))
}

test('matching plan titles expose course and linked work in the row and checkbox name', () => {
  const courses = [course, { id: 'cs', code: 'CS 301', name: 'Algorithms' }]
  const work = courses.map((c, i) => ({
    ...tasks[i],
    courseId: c.id,
    title: i ? 'Graph theory' : 'Cell biology',
  }))
  const sessions = work.map((task, i) => ({
    ...plans[i],
    courseId: task.courseId,
    taskId: task.id,
    title: 'Review',
  }))
  const html = renderOverview(sessions, courses, work)
  for (const text of ['BIO 115 · Cell biology', 'CS 301 · Graph theory']) {
    assert.ok(html.includes('aria-label="Complete Review · ' + text))
    assert.ok(html.split(text).length >= 3, 'show the same identifying context in the row')
  }
})

test('overview identifies duplicate sections, unlinked plans and same-deadline assessments', () => {
  const courses = [
    { ...course, section: '01' },
    { ...course, id: 'other-bio', section: '02' },
  ]
  const other = { ...plans[0], id: 'plan4', courseId: 'other-bio', taskId: undefined }
  const html = renderOverview([...plans, other], courses, tasks)
  assert.match(html, /BIO 115 · Section 02/)
  assert.match(html, /BIO 115 · Section 01 · Reading quiz/)
  assert.match(html, /Ref a123456/)
  assert.match(html, /Ref b123456/)
})

test('Overview orders sessions by actual time across older offsets', () => {
  const sessions = [
    { ...plans[0], title: 'Later session', start: '2026-12-16T10:00:00-05:00' },
    { ...plans[1], title: 'Earlier session', start: '2026-12-16T14:30:00Z' },
  ]
  const html = renderOverview(sessions, [course], tasks)
  assert.ok(html.includes('Later session') && html.indexOf('Earlier session') >= 0)
  assert.ok(html.indexOf('Earlier session') < html.indexOf('Later session'))
})

test('all-plans link includes sessions outside this week while normal planner opens Week', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-17T16:00:00Z') })
  globalThis.window = { location: { search: '?view=all' } }
  t.after(() => {
    delete globalThis.window
  })
  const all = render(Planner)
  assert.ok(all.includes('All study plans'))
  assert.ok(all.includes('Study for Reading quiz'))
  window.location.search = ''
  assert.ok(!render(Planner).includes('All study plans'))
})

test('Student Overview presents four shortcuts, all assessment types and separate deadline lists', (t) => {
  const now = Date.parse(due)
  t.mock.timers.enable({ apis: ['Date'], now })
  const assignments = [
    { ...tasks[0], title: 'Just due' },
    { ...tasks[1], title: 'Future work', due: new Date(now + 1).toISOString() },
  ]
  const signals = assignments.map((task) => ({
    studentId: student.id,
    taskId: task.id,
    probability: 0.72,
    level: 'High',
  }))
  const html = renderOverview(plans.slice(0, 2), [course], assignments, signals)
  for (const action of ['View courses', 'Compare courses', 'View high risk', 'View all plans']) {
    assert.ok(html.includes('class="metricAction">' + action))
  }
  for (const type of ['Quizzes', 'Assignments', 'Exams', 'Projects', 'Labs', 'Other']) {
    assert.ok(html.includes(type + '</button>'))
  }
  assert.ok(html.includes('90 min unfinished'))
  assert.equal((html.match(/data-state="In progress"/g) || []).length, 2)
  const [past, future] = html.split('Past due · 1').at(-1).split('Upcoming tasks')
  assert.ok(html.includes('Past due · 1'))
  assert.ok(past.includes('Just due') && !past.includes('Future work'))
  assert.ok(future.includes('Future work') && !future.includes('Just due'))
})

test('Overview and Alerts distinguish a series across years and identical slots', (t) => {
  globalThis.window = { location: { search: '' } }
  t.after(() => {
    delete globalThis.window
  })
  const sessions = [2026, 2027, 2027].map((year, i) => ({
    ...plans[0],
    id: i + '-test-same',
    start: year + '-12-15T15:00:00Z',
    seriesId: 'repeat',
  }))
  const data = {
    students: [student],
    courses: [course],
    tasks,
    plans: sessions,
    grades: [],
    completed: {},
    dismissed: [],
    reminders: sessions.map((p) => ({ ...p, id: 'plan-' + p.id, at: p.start, read: false })),
  }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  const overview = renderOverview(sessions, [course], tasks)
  const alerts = renderToStaticMarkup(
    createElement(Context.Provider, { value }, createElement(Alerts)),
  )
  for (const [html, action] of [
    [overview, 'Complete'],
    [alerts, 'Edit'],
    [alerts, 'Delete'],
  ]) {
    const labels = Array.from(html.matchAll(/aria-label="([^"]+)"/g), (m) => m[1]).filter((s) =>
      s.startsWith(action + ' Study for Reading quiz'),
    )
    assert.equal(labels.length, 3)
    assert.equal(new Set(labels).size, 3)
    for (const p of sessions)
      assert.ok(labels.some((label) => label.includes(sessionWhen(p.start))))
  }
})

function workloadPage(t, courses, sessions) {
  globalThis.window = { location: { search: '?date=2026-12-14' } }
  t.after(() => {
    delete globalThis.window
  })
  const data = { courses, students: [student], plans: sessions, tasks: [], preferences: {} }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  return renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(Workload)))
}

test('Workload explains an empty enrollment and disables new sessions until a course returns', (t) => {
  const empty = workloadPage(t, [], [])
  assert.match(empty, /No active courses.*restores an archived course/)
  assert.match(empty, /<button[^>]*disabled=""[^>]*>[^]*?Add study block/)
  const restored = workloadPage(t, [course], [])
  assert.doesNotMatch(restored, /No active courses|disabled=""/)
  assert.match(restored, /Biology/)
})

test('course code, name, count and duration survive long sections with a narrow-panel layout', (t) => {
  const code = 'BIOMEDICAL IMMUNOLOGY 12 · Section Engineering West Evening · Summer 2027'
  const plan = {
    ...plans[0],
    taskId: undefined,
    start: '2026-12-15T12:00Z',
    minutes: 90,
    done: true,
  }
  const page = workloadPage(t, [{ ...course, code }], [plan])
  const row = page.slice(page.indexOf('workloadBreakdown'))
  for (const item of [code, 'Biology', '1 study block', '1h 30m / 1h 30m'])
    assert.ok(row.includes(item), item)
  const css = readFileSync(new URL('./courses.css', import.meta.url), 'utf8')
  assert.match(
    css,
    /\.workloadBreakdown \.acLine \.acCode\s*\{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/,
  )
  assert.match(css, /@container workload[^@]*grid-column: 1 \/ -1;/)
})

test('Workload identifies the viewing time zone when the same session crosses local week boundaries', (t) => {
  const old = process.env.TZ
  t.after(() => {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  })
  const plan = { ...plans[0], taskId: undefined, start: '2026-12-14T05:30Z', minutes: 75 }
  for (const [tz, duration] of [
    ['America/New_York', '1h 15m'],
    ['America/Los_Angeles', '0m'],
  ]) {
    process.env.TZ = tz
    const page = workloadPage(t, [course], [plan])
    assert.ok(page.includes(tz.replace(/_/g, ' ')))
    assert.ok(page.includes('0m completed of ' + duration + ' scheduled'))
  }
})
