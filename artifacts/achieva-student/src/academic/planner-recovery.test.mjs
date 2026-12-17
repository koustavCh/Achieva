import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { localDatabase, migrateLocal } from '../../server/local-db.mjs'
import { loadInteractive, mount, nodes, session, text } from './test-render.mjs'

const loader = loadInteractive({ 'App.tsx': 'WorkspaceSession', 'Planner.tsx': 'EditItem' })
const { WorkspaceSession } = await import('../App.tsx')
const { EditItem } = await import('./Planner.tsx')
const { openProfile } = await import('../../server/profiles.ts')
const { handleApi } = await import('../../server/api.ts')
loader.deregister()

// Exercise the real editor and API with one isolated database for both roles.
const sid = 'st-01'
async function fixture(t, role) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T16:00:00Z') })
  const db = new DatabaseSync(':memory:')
  migrateLocal(db)
  t.after(() => db.close())
  const env = { DB: localDatabase(db) }
  const owner = 'fixture'
  const instructor = await openProfile(env.DB, owner, 'instructor', '')
  const student = await openProfile(env.DB, owner, 'student', sid)
  function api(options) {
    const request = new Request('https://fixture.invalid/api/state', options)
    return handleApi(request, env, owner, 'Fictional Instructor')
  }
  const headers = { 'X-Achieva-Profile': instructor.token, 'Content-Type': 'application/json' }
  let drop = 0
  const app = session(t, WorkspaceSession, {
    path: '/planner',
    token: role === 'student' ? student.token : instructor.token,
    preview: role === 'instructor' ? sid : '',
    fetch: async (path, options) => {
      assert.equal(path, '/api/state')
      const response = await api(options)
      if (drop) {
        drop--
        assert.equal(response.status, 200)
        throw TypeError('Lost response')
      }
      return response
    },
  })
  await app.ready()
  return {
    ...app,
    loseSaveAndRead() {
      drop = 2
    },
    async saved() {
      const response = await api({ headers })
      assert.equal(response.status, 200)
      return response.json()
    },
    grade(snapshot) {
      const grade = snapshot.data.grades[0]
      const changes = {
        fields: { emailEnabled: false },
        grades: [[grade.studentId, grade.taskId, 0]],
      }
      const body = JSON.stringify({ version: snapshot.version, changes })
      return api({ method: 'PUT', headers, body })
    },
  }
}

function editor(app, item) {
  const view = mount(EditItem, { context: app.workspace })
  const closed = []
  const render = () =>
    view({
      student: app.workspace().student,
      editor: { type: item?.at ? 'reminder' : 'plan', item },
      close: (at) => closed.push(at),
    })
  return {
    closed,
    submit: () => nodes(render(), 'form')[0].props.onSubmit({ preventDefault() {} }),
    title: (value) => nodes(render(), 'input')[0].props.onChange({ target: { value } }),
    choose(label, value) {
      const field = nodes(render(), 'label').find((node) => text(node).startsWith(label))
      nodes(field, 'select')[0].props.onChange({ target: { value } })
    },
  }
}

for (const role of ['student', 'instructor']) {
  for (const action of ['series', 'detach', 'changed retry']) {
    test(
      role + ' verifies an interrupted planner save after a failed read · ' + action,
      async (t) => {
        const app = await fixture(t, role)
        const detach = action === 'detach'
        if (detach) {
          const plan = editor(app, app.workspace().data.plans[0])
          plan.choose('In-app alert', '15')
          await plan.submit()
        }
        const prior = await app.saved()
        const reminder = prior.data.reminders.find((r) => r.id === 'plan-p1')
        const draft = editor(app, reminder)
        if (detach) draft.choose('Course', '')
        else {
          draft.title('Study series')
          draft.choose('Repeat', 'daily')
          draft.choose('In-app alert', '15')
        }
        app.loseSaveAndRead()
        await draft.submit()
        const first = await app.saved()
        assert.equal(first.version, prior.version + 1)
        assert.equal(draft.closed.length, 0)
        assert.equal(app.workspace().version, prior.version)
        assert.deepEqual(
          app.requests.slice(-2).map((r) => r.method),
          ['PUT', 'GET'],
        )
        if (detach) {
          assert.equal(first.data.reminders.length, prior.data.reminders.length)
          assert.ok(!first.data.reminders.some((r) => r.id === reminder.id))
          assert.equal(
            first.data.reminders.filter((r) => !r.courseId && r.title === reminder.title).length,
            1,
          )
        } else {
          const series = first.data.plans.filter((p) => p.title === 'Study series')
          assert.equal(series.length, 4)
          assert.equal(new Set(series.map((p) => p.id)).size, 4)
          assert.ok(series[0].seriesId && series.every((p) => p.seriesId === series[0].seriesId))
          assert.equal(first.data.reminders.length, prior.data.reminders.length + 4)
        }
        const changed = action === 'changed retry'
        if (changed) draft.title('Different draft')
        await draft.submit()
        assert.deepEqual(await app.saved(), first)
        assert.equal(app.workspace().version, first.version)
        assert.equal(draft.closed.length, changed ? 0 : 1)
        if (changed) assert.doesNotMatch(text(app.render()), /Changes confirmed/)
        else assert.match(text(app.render()), /Changes confirmed/)
      },
    )
  }

  test(
    role + ' leaves an untouched plan, linked alert and concurrent grade save intact',
    async (t) => {
      const app = await fixture(t, role)
      const saveFirst = async (lead) => {
        const draft = editor(app, app.workspace().data.plans[0])
        if (lead) draft.choose('In-app alert', lead)
        await draft.submit()
        assert.equal(draft.closed.length, 1)
      }
      await saveFirst('15')
      await saveFirst('15')
      const before = await app.saved()
      const count = app.requests.length
      await saveFirst()
      assert.equal(app.requests.length, count)
      assert.deepEqual(await app.saved(), before)
      assert.equal((await app.grade(before)).status, 200)
      const current = await app.saved()
      assert.equal(current.version, before.version + 1)
      assert.equal(current.data.grades[0].points, 0)
      assert.deepEqual(current.data.plans, before.data.plans)
      assert.deepEqual(current.data.reminders, before.data.reminders)
    },
  )
}
