import assert from 'node:assert/strict'
import test from 'node:test'
import { button, loadInteractive, mount, nodes, session, text } from './test-render.mjs'
import { courseMatches } from './course-list.ts'
import { searchResults, searchTask } from './workspace-navigation.ts'
import { taskDeadline } from './task-details.ts'
import { checklistDefaults, taskResults } from './checklist.ts'

const loader = loadInteractive({ 'App.tsx': 'WorkspaceSession', 'Courses.tsx': 'CoursePage' })
const { WorkspaceSession } = await import('../App.tsx')
const { CoursePage } = await import('./Courses.tsx')
const { Signals } = await import('./Signals.tsx')
loader.deregister()

const course = (id, code) => ({
  id,
  code,
  name: code + ' course',
  section: '01',
  semester: 'Fall',
  year: 2026,
})
const task = (id, courseId, due = '2026-12-14T18:00Z') => ({
  id,
  courseId,
  title: 'Test ' + id,
  due,
  kind: 'Quiz',
  maxPoints: 10,
})

async function fixture(
  t,
  role,
  courses,
  tasks,
  path = '/risk',
  now = Date.parse('2026-12-14T00:00Z'),
  zone = 'America/New_York',
) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const previous = process.env.TZ
  process.env.TZ = zone
  t.after(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  const student = {
    id: 's',
    name: 'Test Learner',
    email: 'learner@example.org',
    demo: true,
    courseIds: courses.map((c) => c.id),
  }
  const state = {
    version: 1,
    profile: {
      role: role === 'preview' ? 'instructor' : role,
      studentId: role === 'student' ? student.id : '',
      expiresAt: now + 3600000,
    },
    data: {
      students: [student],
      courses,
      tasks,
      grades: [],
      completed: {},
      plans: [],
      reminders: [],
      preferences: {},
      dismissed: [],
      emailEnabled: false,
    },
    mail: [],
    emailConfigured: false,
  }
  const app = session(t, WorkspaceSession, {
    path,
    state,
    preview: role === 'preview' ? student.id : undefined,
  })
  await app.ready()
  const { data } = app.workspace()
  const byId = new Map(data.courses.map((c) => [c.id, c]))
  const entries = data.tasks.map((item) => {
    const course = byId.get(item.courseId)
    return { id: item.id, course, ...searchTask(item, data.tasks, course.code) }
  })
  const risk = () => mount(Signals, { context: app.workspace })
  const list = risk()
  function matches(query, ids) {
    nodes(list(), 'SearchBox')[0].props.change(query)
    const titles = nodes(nodes(list(), 'tbody')[0], 'td')
      .filter((cell) => cell.props.className === 'sgTask')
      .map((cell) => text(nodes(cell, 'strong')[0]))
    assert.deepEqual(titles.sort(), ids.map((id) => 'Test ' + id).sort(), 'Risk ' + query)
    const global = searchResults(entries, query, 20)
    assert.deepEqual(
      global.shown.map((entry) => entry.id),
      ids,
      'Workspace ' + query,
    )
  }
  return { app, risk, list, data, byId, matches }
}

for (const role of ['student', 'preview']) {
  test(
    role + ' temporarily focuses a different enrolled course without losing the shared selection',
    async (t) => {
      const { app, risk, data } = await fixture(
        t,
        role,
        [course('cs', 'CS 301'), course('bio', 'BIO 115')],
        [task('algorithms', 'cs'), task('cells', 'bio')],
        '/courses?course=bio',
      )
      app.workspace().setCourseId('cs')
      const page = mount(CoursePage, { context: app.workspace })
      const detail = page({ course: data.courses[1], learner: app.workspace().student })
      button(detail, 'View risk signals').props.onClick()
      assert.deepEqual(app.workspace().scope.ids, ['cs'])
      const visit = risk()
      assert.match(text(visit()), /Test cells/)
      assert.doesNotMatch(text(visit()), /Test algorithms/)
      const saved = structuredClone(history.state)
      const url = location.href
      const restored = risk()
      nodes(restored(), 'button')
        .find((b) => text(b).includes('BIO 115'))
        .props.onClick()
      assert.match(text(restored()), /Test algorithms/)
      assert.doesNotMatch(text(restored()), /Test cells/)
      assert.deepEqual(app.workspace().scope.ids, ['cs'])
      assert.equal(location.searchParams.has('focusCourse'), false)
      // The same URL pasted as a new link or opened by a different login has no override.
      for (const state of [{}, { riskList: { ...saved.riskList, viewer: 'someone-else' } }]) {
        history.replaceState(state, '', url)
        const linked = risk()
        assert.match(text(linked()), /Course focus unavailable/)
        assert.equal(nodes(linked(), 'tbody').length, 0)
      }
    },
  )
}

for (const role of ['student', 'preview', 'instructor']) {
  test(role + ' matches the complete numeric course code with or without separators', async (t) => {
    const courses = ['16:960:593', '960:593', '11:960:593', '16:960:5935', '960:593A'].map(
      (code, i) => course('c' + i, code),
    )
    const { data, byId, matches } = await fixture(
      t,
      role,
      courses,
      courses.map((c) => task(c.id, c.id)),
    )
    for (const query of ['960:593 Section 01 Fall 2026', '960:593 · Section 01 · Fall 2026']) {
      assert.deepEqual(
        data.courses.filter((c) => courseMatches(c, query)),
        [data.courses[1]],
      )
      const rows = taskResults(
        data.tasks,
        { ...checklistDefaults, query },
        Date.now(),
        byId,
        new Map(),
        false,
      )
      assert.deepEqual(
        rows.map((row) => row.id),
        ['c1'],
      )
      matches(query, ['c1'])
    }
  })

  test(
    role +
      ' matches a copied date and clock time independently of course year and sibling deadlines',
    async (t) => {
      const tasks = [
        task('pm', 'c'),
        task('late', 'c', '2026-12-15T04:00Z'),
        task('am', 'c', '2026-12-14T06:00Z'),
        task('later', 'c', '2027-12-14T18:00Z'),
      ]
      const { matches } = await fixture(t, role, [course('c', 'ST 101')], tasks)
      matches('Dec 14, 2026, 1:00 PM', ['pm'])
      matches('Dec 14, 2026, 11:00 PM', ['late'])
      matches('Dec 14, 2026, 1:00 AM', ['am'])
      matches('Dec 14, 2026', ['pm', 'late', 'am'])
      matches('2026-12-14', ['pm', 'late', 'am'])
      matches('Dec 14, 2027', ['later'])
    },
  )

  test(
    role + ' distinguishes repeated local minutes on screen and in copied searches',
    async (t) => {
      const tasks = [
        task('first', 'c', '2027-11-07T05:30Z'),
        task('second', 'c', '2027-11-07T06:30Z'),
      ]
      const { list, matches } = await fixture(
        t,
        role,
        [course('c', 'ST 101')],
        tasks,
        '/risk',
        Date.parse('2027-11-07T05:45Z'),
      )
      const screen = text(list())
      assert.match(screen, /1:30 AM EDT/)
      assert.match(screen, /1:30 AM EST/)
      const rows = nodes(nodes(list(), 'tbody')[0], 'tr').map(text)
      assert.match(
        rows.find((row) => row.includes('Test first')),
        /Past due/,
      )
      assert.doesNotMatch(
        rows.find((row) => row.includes('Test second')),
        /Past due/,
      )
      for (const item of tasks) matches(taskDeadline(item), [item.id])
      matches('Nov 7, 2027, 1:30 AM', ['first', 'second'])
    },
  )
}

for (const [zone, first, second] of [
  ['Europe/London', '2027-10-31T00:30Z', '2027-10-31T01:30Z'],
  ['Australia/Lord_Howe', '2027-04-03T14:45Z', '2027-04-03T15:15Z'],
]) {
  test(zone + ' narrows repeated deadlines by the complete displayed offset', async (t) => {
    const tasks = [task('first', 'c', first), task('second', 'c', second)]
    const { matches } = await fixture(
      t,
      'student',
      [course('c', 'ST 101')],
      tasks,
      '/risk',
      Date.parse(first),
      zone,
    )
    assert.notEqual(taskDeadline(tasks[0]), taskDeadline(tasks[1]))
    for (const item of tasks) matches(taskDeadline(item), [item.id])
  })
}
