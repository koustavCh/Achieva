import assert from 'node:assert/strict'
import test from 'node:test'
import { clearProfile, listViewer, rememberProfile } from './profile-client.ts'
import { button, loadInteractive, mount, nodes, session, until } from './test-render.mjs'

const loader = loadInteractive({ 'App.tsx': 'Shell, WorkspaceSession' })
const { Shell, WorkspaceSession } = await import('../App.tsx')
const { Courses } = await import('./Courses.tsx')
const { Signals } = await import('./Signals.tsx')
const { studentData } = await import('../../server/student-access.ts')
loader.deregister()

const sid = 'learner'
const expiresAt = Date.now() + 3600000
function snapshot(role) {
  const student = {
    id: sid,
    name: 'Sam Lee',
    courseIds: ['a'],
    demo: true,
    email: 'sam@example.org',
  }
  const course = { code: 'CS 301', name: 'Algorithms', instructor: 'Lee', room: 'Hall 2' }
  const data = {
    courses: [
      { ...course, id: 'a', section: '01' },
      { ...course, id: 'b', section: '02' },
    ],
    students: [student, { ...student, id: 'other', email: 'other@example.org', courseIds: ['b'] }],
    grades: [],
    tasks: [],
    plans: [],
    reminders: [],
    completed: {},
    preferences: {},
    emailEnabled: false,
    dismissed: [],
  }
  return {
    data: role === 'student' ? studentData(data, sid) : data,
    profile: { role, studentId: role === 'student' ? sid : '', expiresAt },
    version: 1,
    mail: [],
    ownerName: '',
    emailConfigured: false,
  }
}

function shell(app) {
  const render = mount(Shell, { context: app.workspace })
  return () => render(nodes(app.render(), 'Shell')[0].props)
}

for (const path of ['/risk', '/courses', '/courses?from=overview']) {
  test(
    path + ' restores queries on Back but separates learners, profiles and fresh logins',
    async (t) => {
      const app = session(t, WorkspaceSession, {
        path,
        state: snapshot('instructor'),
        token: 'first-private-grant',
      })
      rememberProfile('first-private-grant')
      await app.ready()
      app.workspace().switchView('student', sid)
      const context = app.workspace()
      assert.equal(context.view, 'student')
      assert.equal(context.data.courses[0].code, 'CS 301 · Section 01')
      assert.equal(context.data.courses.length, 1)
      assert.equal(context.catalog.courses.length, 2)
      assert.equal(context.data.students.length, 2)
      const page = path === '/risk' ? Signals : Courses
      function visit(view, entry, edit) {
        history.replaceState(structuredClone(entry), '', path)
        const render = mount(page, { context: view })
        const field = () => nodes(render(), page === Signals ? 'SearchBox' : 'Find')[0].props
        if (edit) (page === Signals ? field().change : field().onChange)(edit)
        const value = field().value
        render.unmount()
        return value
      }
      // Old entries had no login stamp. Ignore them even when the learner ID matches.
      assert.equal(
        visit(context, {
          riskList: { viewer: 'student-' + sid, query: 'old' },
          courseList: { visit: 'ach-course-list-' + sid, query: 'old' },
        }),
        '',
      )
      const query = 'prior private search'
      assert.equal(visit(context, {}, query), query)
      const saved = structuredClone(history.state)
      assert.doesNotMatch(JSON.stringify(saved), /first-private-grant/)
      assert.equal(visit(context, saved), query)
      // Reload the module without its in-memory marker, retaining the same session storage.
      const reloaded = await import('./profile-client.ts?reload=' + encodeURIComponent(path))
      assert.equal(
        reloaded.listViewer(context.profile, context.view, sid),
        listViewer(context.profile, context.view, sid),
      )
      if (path === '/courses') assert.equal(visit(context, {}), query)
      app.workspace().switchView('student', 'other')
      const other = app.workspace()
      assert.equal(other.data.courses[0].code, 'CS 301 · Section 02')
      assert.equal(visit(other, saved), '')
      const signedIn = snapshot('student')
      const personal = {
        ...context,
        ...signedIn,
        catalog: signedIn.data,
        student: signedIn.data.students[0],
      }
      assert.equal(visit(personal, saved), '')
      clearProfile()
      rememberProfile('second-private-grant')
      // Clock and role are intentionally unchanged across these two logins.
      assert.equal(visit(context, saved), '')
      assert.equal(visit(personal, {}, 'learner search'), 'learner search')
      const mine = structuredClone(history.state)
      assert.equal(visit(personal, mine), 'learner search')
      clearProfile()
      rememberProfile('third-private-grant')
      assert.equal(visit(context, mine), '')
      assert.equal(visit(personal, mine), '')
      clearProfile()
    },
  )
}

for (const role of ['student', 'instructor']) {
  test(
    role + ' account keeps the pending weekly target visible and ignores further edits',
    async (t) => {
      const state = snapshot(role)
      const pending = Promise.withResolvers()
      const failed = Promise.withResolvers()
      let attempt = 0
      const app = session(t, WorkspaceSession, {
        state,
        path: '/workload',
        fetch: async (_, options) => {
          if (options.method !== 'PUT') return Response.json(state)
          return ++attempt === 1 ? pending.promise : failed.promise
        },
      })
      await app.ready()
      if (role === 'instructor') app.workspace().switchView('student', sid)
      const render = shell(app)
      button(
        render(),
        'Account menu, ' + (role === 'instructor' ? 'Instructor' : 'Student'),
      ).props.onClick()
      button(render(), 'Workspace settings').props.onClick()
      const target = () => nodes(nodes(render(), 'Modal')[0], 'select')[0].props
      const change = (value) => target().onChange({ target: { value } })
      assert.equal(target().value, '14')
      change('10')
      assert.equal(target().value, '10')
      assert.equal(target().disabled, true)
      change('30')
      assert.equal(target().value, '10')
      const writes = app.requests.filter((r) => r.method === 'PUT')
      assert.equal(writes.length, 1)
      const prefs = { [sid + ':target']: '10' }
      assert.deepEqual(writes[0].body.changes.fields, { emailEnabled: false, preferences: prefs })
      assert.equal(!!writes[0].body.preview, role === 'instructor')
      pending.resolve(
        Response.json({ ...state, version: 2, data: { ...state.data, preferences: prefs } }),
      )
      await until(() => !target().disabled)
      assert.equal(target().value, '10')
      assert.equal(app.workspace().data.preferences[sid + ':target'], '10')
      change('30')
      assert.equal(target().value, '30')
      failed.resolve(Response.json({ error: 'Save declined' }, { status: 400 }))
      await until(() => !target().disabled)
      assert.equal(target().value, '10')
      assert.equal(attempt, 2)
    },
  )

  test(
    role + ' workspace search waits for composition to finish before opening a result',
    async (t) => {
      const app = session(t, WorkspaceSession, { state: snapshot(role) })
      await app.ready()
      const render = shell(app)
      button(render(), 'Search workspace').props.onClick()
      const field = () =>
        nodes(render(), 'input').find((n) => n.props['aria-label'] === 'Search').props
      field().onChange({ target: { value: 'Algorithms' } })
      for (const event of [
        { nativeEvent: { isComposing: true, keyCode: 13 } },
        { nativeEvent: { isComposing: false, keyCode: 229 } },
        { keyCode: 229 },
      ]) {
        field().onKeyDown({ key: 'Enter', ...event })
        assert.equal(location.pathname, '/')
        assert.equal(field().value, 'Algorithms')
      }
      field().onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 } })
      assert.equal(location.pathname + location.search, '/courses?course=a')
      assert.equal(nodes(render(), 'input').length, 0)
      assert.equal(app.requests.length, 1)
    },
  )
}
