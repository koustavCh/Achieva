import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadInteractive, mount, button, nodes, session, text, until } from './test-render.mjs'

const loader = loadInteractive({
  'App.tsx': 'WorkspaceSession,Shell',
  'Instructor.tsx': 'StudentEditor',
})
const { WorkspaceSession, Shell } = await import('../App.tsx')
const { StudentEditor } = await import('./Instructor.tsx')
const { CourseEditor } = await import('./CourseEditor.tsx')
const { MailSettings } = await import('./MailSettings.tsx')
const { Workload } = await import('./Courses.tsx')
const { workspaceUpdate } = await import('./workspace-update.ts')
const { handleApi } = await import('../../server/api.ts')
const { openProfile } = await import('../../server/profiles.ts')
const { localDatabase, migrateLocal } = await import('../../server/local-db.mjs')
loader.deregister()
const st = 'st-01',
  key = st + ':target'
const student = (d) => d.students.find((s) => s.id === 'sampletrial')
const loss = (reply, n) => {
  if (n === 2 || n === 3) throw new TypeError('Lost save and subsequent check')
  return reply
}
async function prep(t, role, simulate, path = '/', mail) {
  t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected network request')
  })
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-14T17:03:00Z') })
  const db = new DatabaseSync(':memory:')
  migrateLocal(db)
  t.after(() => db.close())
  const env = {
    DB: localDatabase(db),
    RESEND_API_KEY: 'offline-fake',
    ALERT_FROM: 'Sample <test@example.com>',
  }
  const owner = 'Fictional'
  const ins = await openProfile(env.DB, owner, 'instructor', '')
  const stu = await openProfile(env.DB, owner, 'student', st)
  const tok = role === 'student' ? stu.token : ins.token
  const send = (route, opts) =>
    handleApi(new Request('https://fixture.invalid' + route, opts), env, owner, 'Fictional')
  const api = async (grant, prev, edit, status = 200) => {
    const opts = {
      headers: {
        'X-Achieva-Profile': grant.token,
        'X-Achieva-Client': '1',
        'Content-Type': 'application/json',
      },
    }
    if (edit) {
      const next = structuredClone(prev.data)
      edit(next)
      Object.assign(opts, {
        method: 'PUT',
        body: JSON.stringify({ version: prev.version, changes: workspaceUpdate(prev.data, next) }),
      })
    }
    const res = await send('/api/state', opts)
    assert.equal(res.status, status)
    return res.json()
  }
  if (mail) {
    const state = await api(ins)
    const data = state.data
    const course = [data.courses[0].id, data.courses[1].id]
    const learner = {
      id: 'sampletrial',
      name: 'Synthetic Test',
      year: 'Year 2',
      courseIds: course,
      email: 'synthetic@fixture.school',
      emailOptIn: mail.optedIn,
    }
    data.students.push(learner)
    for (const t of data.tasks.filter(
      (tt) => tt.courseId === course[0] && Date.parse(tt.due) < Date.now(),
    )) {
      data.grades.push({ studentId: learner.id, taskId: t.id, points: 0 })
    }
    data.emailEnabled = mail.enabled
    data.mailManual = false
    data.mailCourses = [course[0]]
    data.mailTemplate = { style: 'support', note: 'Sample only' }
    const seed = await send('/api/state', {
      method: 'PUT',
      headers: {
        'X-Achieva-Profile': ins.token,
        'X-Achieva-Client': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ version: state.version, data }),
    })
    assert.equal(seed.status, 200)
  }
  const captured = []
  let responses = 0
  const app = session(t, WorkspaceSession, {
    path,
    token: tok,
    preview: role === 'preview' ? st : undefined,
    fetch: async (route, opts) => {
      if (route === 'https://api.resend.com/emails') {
        captured.push(JSON.parse(opts.body))
        return Response.json({ id: 'stub' + captured.length })
      }
      assert.match(route, /^\/api\//)
      if (opts.method === 'PUT') simulate?.beforeSave?.()
      const reply = await send(route, opts)
      if (simulate) return simulate(reply, ++responses, opts.method)
      return reply
    },
  })
  await app.ready()
  return { app, ins, stu, api, captured }
}
function editor(app) {
  const render = mount(StudentEditor, { context: app.workspace })
  const props = { original: student(app.workspace().data), search: '', close() {}, onSaved() {} }
  const ui = () => render(props)
  async function submit() {
    nodes(ui(), 'form')[0].props.onSubmit({ preventDefault() {} })
    await until(() => !app.workspace()?.busy)
  }
  async function consent(checked) {
    const box = () =>
      nodes(ui(), 'input')
        .filter((i) => i.props.type === 'checkbox')
        .at(-1).props
    assert(!box().disabled)
    box().onChange({ target: { checked } })
    assert.equal(box().checked, checked)
    await submit()
  }
  return { ui, submit, consent }
}
const once = (response, n) => {
  if (n === 2) throw new TypeError('Response lost')
  return response
}
for (const error of ['transport', 'gateway', 'unconfirmed']) {
  test('A saved opt-in can be revoked after a lost response: ' + error, async (t) => {
    const simulate =
      error === 'unconfirmed'
        ? loss
        : error === 'transport'
          ? once
          : (response, n) =>
              n === 2 ? Response.json({ error: 'Gateway timeout' }, { status: 504 }) : response
    const { app, ins, api, captured } = await prep(t, 'instructor', simulate, '/students', {
      optedIn: false,
      enabled: false,
    })
    const before = app.revision()
    await editor(app).consent(true)
    assert.equal(student((await api(ins)).data).emailOptIn, true)
    if (error === 'unconfirmed') {
      assert.equal(app.workspace(), undefined)
      await button(app.render(), 'Check saved records').props.onClick()
      await app.ready()
    }
    assert.notEqual(app.revision(), before)
    assert.equal(student(app.workspace().data).emailOptIn, true)
    assert.match(text(app.render()), /interrupted/)
    assert.equal(app.requests.filter((r) => r.method === 'PUT').length, 1)
    await editor(app).consent(false)
    const current = await api(ins)
    assert.equal(student(current.data).emailOptIn, false)
    const enabled = await api(ins, current, (d) => (d.emailEnabled = true))
    assert.equal(
      enabled.mail.filter((m) => m.studentId === 'sampletrial' && m.status === 'sent').length,
      0,
    )
    assert.equal(captured.length, 0)
  })
}
test('An interrupted course edit waits for a verified snapshot without replaying the change', async (t) => {
  const { app, api, ins } = await prep(t, 'instructor', loss, '/courses')
  await app.workspace().save((d) => {
    d.courses[0].room = 'Lab 12'
  })
  assert.equal(app.workspace(), undefined)
  assert.match(text(app.render()), /Check the interrupted save/)
  await button(app.render(), 'Check saved records').props.onClick()
  await app.ready()
  assert.equal(app.workspace().data.courses[0].room, 'Lab 12')
  assert.equal(app.workspace().version, (await api(ins)).version)
  assert.deepEqual(
    app.requests.map((r) => r.method),
    ['GET', 'PUT', 'GET', 'GET'],
  )
})
for (const manual of [false, true])
  for (const doubleLoss of [false, true]) {
    test(
      'Delivery settings recover without a second submission: ' +
        (manual ? 'manual' : 'automatic') +
        ', failed check=' +
        doubleLoss,
      async (t) => {
        let lostWrite = false,
          lostRead = false
        const { app, api, ins, captured } = await prep(
          t,
          'instructor',
          (response, _n, method) => {
            if (method === 'PUT' && !lostWrite) {
              lostWrite = true
              throw new TypeError('Dropped write response')
            }
            if (doubleLoss && lostWrite && !lostRead) {
              lostRead = true
              throw new TypeError('Interrupted refresh')
            }
            return response
          },
          '/emails',
          { optedIn: true, enabled: false },
        )
        const before = app.revision()
        let mc = mount(MailSettings, { context: app.workspace })
        const render = () => mc({ close() {} })
        const hit = async (name) => {
          const b = button(render(), name)
          assert(!b.props.disabled)
          await b.props.onClick()
          await until(() => !app.workspace()?.busy)
        }
        if (manual)
          nodes(render(), 'input')
            .find((n) => n.props.type === 'radio')
            .props.onChange()
        await hit('Enable email')
        await hit(manual ? 'Enable manual delivery' : 'Enable and send')
        if (doubleLoss) {
          assert.equal(app.workspace(), undefined)
          await button(app.render(), 'Check saved records').props.onClick()
          await app.ready()
        }
        assert.notEqual(app.revision(), before)
        assert.equal(app.workspace().data.emailEnabled, true)
        assert.equal((await api(ins)).version, app.workspace().version)
        assert.equal(app.requests.filter((r) => r.method === 'PUT').length, 1)
        assert.equal(captured.length, manual ? 0 : 2)
        mc = mount(MailSettings, { context: app.workspace })
        assert.match(text(render()), /Live delivery/)
        await hit('Disable email')
        assert.equal((await api(ins)).data.emailEnabled, false)
        assert.equal(app.workspace().data.emailEnabled, false)
        assert.equal(captured.length, manual ? 0 : 2)
      },
    )
  }
test('Reordering identical enrollments does not trigger automatic email in the editor or API', async (t) => {
  const { app, ins, api, captured } = await prep(t, 'instructor', undefined, '/students', {
    optedIn: true,
    enabled: true,
  })
  const { ui, submit } = editor(app)
  const boxes = () =>
    nodes(nodes(ui(), 'fieldset')[0], 'input')
      .filter((i) => i.props.type === 'checkbox')
      .map((i) => i.props)
  const original = await api(ins)
  assert(boxes()[0].checked && boxes()[1].checked)
  boxes()[0].onChange({ target: { checked: false } })
  assert(!boxes()[0].checked)
  boxes()[0].onChange({ target: { checked: true } })
  await submit()
  assert.equal(app.requests.filter((r) => r.method === 'PUT').length, 0)
  const newState = await api(ins, original, (d) => student(d).courseIds.reverse())
  assert.equal(newState.version, original.version)
  assert.deepEqual(student(newState.data), student(original.data))
  assert.deepEqual(newState.mail, original.mail)
  assert.equal(captured.length, 0)
})
for (const role of ['student', 'preview']) {
  test(role + ' rechecks an unconfirmed weekly goal before restoring the default', async (t) => {
    const { app, api, stu } = await prep(t, role, loss, '/workload')
    const page = mount(Workload, { context: app.workspace })
    button(page(), 'Edit goal').props.onClick()
    const fd = new FormData()
    t.mock.method(globalThis, 'FormData', function () {
      return fd
    })
    const select = async (target) => {
      fd.set('target', target)
      await nodes(page(), 'form')[0].props.onSubmit({ preventDefault() {} })
      await until(() => !app.workspace().busy)
    }
    await select('24')
    assert.match(text(app.render()), /Could not confirm/)
    assert.equal(nodes(page(), 'form').length, 1)
    await select('14')
    const saved = await api(stu)
    assert.equal(saved.data.preferences[key], '24')
    assert.equal(nodes(page(), 'form').length, 1)
    assert.equal(app.requests.length, 4)
    assert.equal(app.workspace().data.preferences[key], '24')
    await select('14')
    assert.equal((await api(stu)).data.preferences[key], '14')
  })
}
for (const role of ['student', 'preview']) {
  test(role + ' conflicting unrelated profile save under Settings', async (t) => {
    const { app, api, ins, stu } = await prep(t, role)
    const render = mount(Shell, { context: app.workspace })
    const ui = () => render(nodes(app.render(), 'Shell')[0].props)
    button(ui(), 'Account menu, ' + (role === 'student' ? 'Student' : 'Instructor')).props.onClick()
    nodes(ui(), 'button')
      .find((n) => text(n).trim() === 'Workspace settings')
      .props.onClick()
    const controls = () => nodes(nodes(ui(), 'Modal')[0], 'select')[0].props
    const other = role === 'student' ? ins : stu
    const v = await api(other)
    const update = await api(other, v, (d) => {
      if (role === 'student') d.grades[0].points = 3
      else d.preferences[st + ':favorite:cs-301'] = 'yes'
    })
    assert.equal(update.version, 2)
    controls().onChange({ target: { value: '24' } })
    assert.equal(controls().value, '24')
    await until(() => !controls().disabled)
    assert.equal(controls().value, '24')
    assert.match(text(app.render()), /draft is still open/)
    await button(ui(), 'Save target').props.onClick()
    await until(() => !app.workspace().busy)
    assert.equal((await api(stu)).data.preferences[key], '24')
  })
}
for (const role of ['student', 'preview'])
  for (const simultaneous of ['room', 'goal']) {
    test(role + ' workload goal conflict with ' + simultaneous, async (t) => {
      const { app, api, stu, ins } = await prep(t, role, undefined, '/workload')
      const page = mount(Workload, { context: app.workspace })
      button(page(), 'Edit goal').props.onClick()
      const fd = new FormData()
      t.mock.method(globalThis, 'FormData', function () {
        return fd
      })
      fd.set('target', '18')
      const select = async () => {
        await nodes(page(), 'form')[0].props.onSubmit({ preventDefault() {} })
        await until(() => !app.workspace().busy)
      }
      const v = await api(ins)
      const before = app.revision()
      await api(ins, v, (d) => {
        if (simultaneous === 'room') d.courses[0].room = 'Other Lab'
        else d.preferences[key] = '24'
      })
      await select()
      if (simultaneous === 'room') {
        assert.equal(app.revision(), before)
        assert.match(text(app.render()), /draft is still open/)
        await select()
        const view = await api(ins)
        assert.equal(view.data.preferences[key], '18')
        assert.equal(view.data.courses[0].room, 'Other Lab')
      } else {
        assert.notEqual(app.revision(), before)
        assert.equal((await api(stu)).data.preferences[key], '24')
      }
    })
  }

for (const lateCommit of [false, true]) {
  test(
    'An unsent room draft survives a verified unchanged version, late save=' + lateCommit,
    async (t) => {
      let first = true
      const failure = (reply) => reply
      failure.beforeSave = () => {
        if (first) {
          first = false
          throw new TypeError('Interrupted before delivery')
        }
      }
      const { app, api, ins } = await prep(t, 'instructor', failure, '/courses')
      const before = app.revision()
      const original = app.workspace().data.courses[0]
      const form = mount(CourseEditor, { context: app.workspace })
      let closed = false
      const view = () =>
        form({
          original,
          close() {
            closed = true
          },
        })
      const room = () =>
        nodes(view(), 'input').find((n) => n.props.placeholder === 'Room or online').props
      const submit = async () => {
        nodes(view(), 'form')[0].props.onSubmit({ preventDefault() {} })
        await until(() => !app.workspace()?.busy)
      }
      room().onChange({ target: { value: 'Lab 12' } })
      await submit()
      assert.equal(app.revision(), before)
      assert.equal(closed, false)
      assert.equal(room().value, 'Lab 12')
      assert.match(text(app.render()), /draft is still open/)
      const current = await api(ins)
      assert.equal(current.data.courses[0].room, original.room)
      if (lateCommit) {
        await api(ins, current, (d) => (d.courses[0].room = 'Lab 12'))
        room().onChange({ target: { value: original.room } })
        await submit()
        assert.notEqual(app.revision(), before)
        assert.doesNotMatch(text(app.render()), /No changes/)
        assert.deepEqual(
          app.requests.map((r) => r.method),
          ['GET', 'PUT', 'GET', 'GET'],
        )
      } else {
        await submit()
        assert.equal(closed, true)
        assert.deepEqual(
          app.requests.map((r) => r.method),
          ['GET', 'PUT', 'GET', 'PUT'],
        )
      }
      assert.equal(app.workspace().data.courses[0].room, 'Lab 12')
      assert.equal((await api(ins)).data.courses[0].room, 'Lab 12')
    },
  )
}
test('Consent still requires explicit review on an interrupted request and unchanged server version', async (t) => {
  const failure = (reply) => reply
  failure.beforeSave = () => {
    throw new TypeError('Interrupted before delivery')
  }
  const { app, ins, api } = await prep(t, 'instructor', failure, '/students', {
    optedIn: false,
    enabled: false,
  })
  await editor(app).consent(true)
  assert.equal(app.workspace(), undefined)
  await button(app.render(), 'Check saved records').props.onClick()
  await app.ready()
  assert.equal(student(app.workspace().data).emailOptIn, false)
  assert.equal(student((await api(ins)).data).emailOptIn, false)
  assert.deepEqual(
    app.requests.map((r) => r.method),
    ['GET', 'PUT', 'GET', 'GET'],
  )
})
