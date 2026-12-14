import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { button, loadInteractive, mount, nodes, session, text, until } from './test-render.mjs'
import { calculateRisks } from './risk.ts'
import { deliveryReceipt, matchesRecordSave } from './save-receipt.ts'
import { workspaceUpdate } from './workspace-update.ts'

const loader = loadInteractive({
  'App.tsx': 'Shell, WorkspaceSession',
  'Instructor.tsx': 'GradeEditor',
})
const { Shell, WorkspaceSession } = await import('../App.tsx')
const { GradeEditor } = await import('./Instructor.tsx')
const { Workload } = await import('./Courses.tsx')
const { Emails, Signals } = await import('./Signals.tsx')
const { reconcile } = await import('../../server/mail.ts')
const { MailReview } = await import('./MailReview.tsx')
loader.deregister()

const start = Date.parse('2026-12-14T15:00:00Z')
const sid = 'learner'
const target = sid + ':target'
const course = { id: 'c', name: 'Algorithms', code: 'CS 301', section: '01' }
const student = {
  id: sid,
  name: 'Test Learner',
  year: 'Year 1',
  email: 'test@fixture.school',
  courseIds: ['c'],
}
const task = {
  id: 'a',
  title: 'Quiz',
  courseId: 'c',
  kind: 'Quiz',
  maxPoints: 25,
  due: new Date(start - 60000).toISOString(),
}

function fixture(t, role) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  return {
    version: 2,
    profile: { role, studentId: role === 'student' ? sid : '', expiresAt: start + 3600000 },
    data: {
      students: [student],
      courses: [course],
      tasks: [task],
      grades: [{ studentId: sid, taskId: task.id, points: 22 }],
      plans: [],
      reminders: [],
      completed: {},
      dismissed: [],
      preferences: { [target]: '14' },
      emailEnabled: false,
    },
    mail: [],
    emailConfigured: false,
  }
}
const goal = (d) => {
  d.preferences[target] = '24'
}
const score = (d) => {
  d.grades[0].points = 1
}
function changed(initial, apply) {
  const result = structuredClone(initial)
  result.version++
  apply(result.data)
  return result
}
function save(app, apply) {
  return app
    .workspace()
    .save(apply, 'Saved', apply === goal ? { kind: 'goal', key: target } : { kind: 'record' })
}
const methods = (app) => app.requests.map((r) => r.method)
const lost = () => {
  throw TypeError('Lost response')
}

function gradeEditor(app) {
  const close = []
  const view = mount(GradeEditor, { context: app.workspace })
  const render = () =>
    view({
      initial: { studentId: sid, taskId: task.id, fixed: true },
      roster: [student],
      tasks: [task],
      close: (result) => close.push(result),
    })
  const input = () => nodes(render(), 'input')[0].props
  return {
    close,
    input,
    edit(value) {
      input().onChange({ target: { value } })
    },
    submit() {
      nodes(render(), 'form')[0].props.onSubmit({ preventDefault() {} })
    },
  }
}

for (const role of ['student', 'instructor']) {
  const apply = role === 'student' ? goal : score
  test(
    role + ' cannot start overlapping retries or replace a confirmed save with a late GET',
    async (t) => {
      const state = fixture(t, role)
      const next = changed(state, apply)
      const delayed = Promise.withResolvers()
      let attempt = 0
      const app = session(t, WorkspaceSession, {
        fetch: async (_, options) => {
          if (options.method === 'PUT') return Response.json(next)
          if (++attempt === 1) return lost()
          if (attempt === 2) return delayed.promise
          return Response.json(state)
        },
      })
      const retry = () => button(app.render(), 'Try again').props.onClick
      await until(() => text(app.render()).includes('Try again'))
      const queuedClick = retry()
      queuedClick()
      queuedClick()
      assert.equal(attempt, 2)
      assert.doesNotMatch(text(app.render()), /Try again/)
      t.mock.timers.tick(12001)
      await until(() => text(app.render()).includes('Try again'))
      assert.ok(app.requests[1].signal.aborted)
      retry()()
      await app.ready()
      assert.equal(await save(app, apply), true)
      delayed.resolve(Response.json(state))
      await setImmediate()
      queuedClick()
      assert.deepEqual(methods(app), ['GET', 'GET', 'GET', 'PUT'])
      assert.deepEqual(app.workspace().catalog, next.data)
      assert.equal(app.workspace().version, next.version)
    },
  )

  for (const body of [false, true]) {
    test(
      role + ' releases the editor after stalled ' + (body ? 'JSON and readback' : 'headers'),
      async (t) => {
        const state = fixture(t, role)
        const hang = new Promise(() => {})
        const app = session(t, WorkspaceSession, {
          fetch: async () => {
            if (app.requests.length === 1 || (!body && app.requests.length === 3))
              return Response.json(state)
            return body ? { ok: true, status: 200, json: () => hang } : hang
          },
        })
        await app.ready()
        const revision = app.revision()
        const editor = role === 'instructor' ? gradeEditor(app) : null
        const workload = mount(Workload, { context: app.workspace })
        if (editor) {
          editor.edit('1')
          editor.submit()
        } else {
          button(workload(), 'Edit goal').props.onClick()
          const form = new FormData()
          form.set('target', '24')
          t.mock.method(globalThis, 'FormData', function () {
            return form
          })
          void nodes(workload(), 'form')[0].props.onSubmit({ preventDefault() {} })
        }
        assert.equal(app.workspace().busy, true)
        assert.equal(await save(app, apply), false)
        await setImmediate()
        t.mock.timers.tick(20001)
        await until(() => app.requests.length === 3)
        assert.ok(app.requests[1].signal.aborted)
        if (body) {
          await setImmediate()
          assert.ok(app.workspace().busy)
          t.mock.timers.tick(12001)
          assert.ok(app.requests[2].signal.aborted)
        }
        await until(() => !app.workspace().busy)
        assert.deepEqual(methods(app), ['GET', 'PUT', 'GET'])
        assert.equal(app.revision(), revision)
        assert.match(text(app.render()), /Could not confirm the save/)
        if (editor) {
          assert.equal(editor.input().value, '1')
          assert.equal(editor.close.length, 0)
        } else {
          assert.equal(button(workload(), 'Save goal').props.disabled, false)
          assert.equal(app.requests[1].body.changes.fields.preferences[target], '24')
        }
      },
    )
  }

  test(
    role + ' verifies a lost save with one authenticated read, including the Settings target',
    async (t) => {
      const state = fixture(t, role)
      const next = changed(state, apply)
      const app = session(t, WorkspaceSession, {
        fetch: async (_, options) => {
          assert.equal(options.headers['X-Achieva-Profile'], 'fixture')
          if (options.method === 'PUT') return lost()
          return Response.json(app.requests.length === 1 ? state : next)
        },
      })
      await app.ready()
      if (role === 'instructor') {
        const editor = gradeEditor(app)
        editor.edit('1')
        editor.submit()
        await until(() => !app.workspace().busy)
        assert.equal(editor.close[0].points, 1)
      } else {
        const shell = mount(Shell, { context: app.workspace })
        const ui = () => shell({ route: '/', visit: 0 })
        button(ui(), 'Account menu, Student').props.onClick()
        nodes(ui(), 'button')
          .find((b) => text(b).trim() === 'Workspace settings')
          .props.onClick()
        const field = () => nodes(nodes(ui(), 'Modal')[0], 'select')[0].props
        field().onChange({ target: { value: '24' } })
        assert.equal(field().disabled, true)
        await until(() => !app.workspace().busy)
        assert.equal(field().value, '24')
      }
      assert.deepEqual(methods(app), ['GET', 'PUT', 'GET'])
      assert.deepEqual(app.workspace().catalog, next.data)
      assert.match(text(app.render()), /Changes confirmed/)
    },
  )

  test(role + ' recognizes a committed save on retry when both responses were lost', async (t) => {
    const state = fixture(t, role)
    const next = changed(state, apply)
    const app = session(t, WorkspaceSession, {
      fetch: async () => {
        switch (app.requests.length) {
          case 1:
            return Response.json(state)
          case 2:
          case 3:
            return lost()
          case 4:
            return new Response(null, { status: 409 })
          default:
            return Response.json(next)
        }
      },
    })
    await app.ready()
    const key = app.revision()
    assert.equal(await save(app, apply), false)
    assert.equal(app.revision(), key)
    assert.equal(await save(app, apply), true)
    assert.equal(app.revision(), key)
    assert.deepEqual(methods(app), ['GET', 'PUT', 'GET', 'PUT', 'GET'])
    assert.deepEqual(app.requests[1].body, app.requests[3].body)
    assert.match(text(app.render()), /Changes confirmed/)
    assert.doesNotMatch(text(app.render()), /cancelled/)
  })
}

test('an earlier unconfirmed grade must be checked before treating a reverted score as unchanged', async (t) => {
  const initial = fixture(t, 'instructor')
  const posted = changed(initial, score)
  const reverted = changed(posted, (d) => {
    d.grades[0].points = 22
  })
  const app = session(t, WorkspaceSession, {
    fetch: async () => {
      switch (app.requests.length) {
        case 1:
          return Response.json(initial)
        case 2:
        case 3:
        case 4:
          return lost()
        case 5:
          return Response.json(posted)
        default:
          return Response.json(reverted)
      }
    },
  })
  await app.ready()
  const editor = gradeEditor(app)
  const submit = async () => {
    editor.submit()
    await until(() => !app.workspace().busy)
  }
  editor.edit('1')
  await submit()
  editor.edit('22')
  await submit()
  assert.match(text(app.render()), /Could not check the earlier save/)
  assert.equal(editor.close.length, 0)
  await submit()
  assert.deepEqual(methods(app), ['GET', 'PUT', 'GET', 'GET', 'GET'])
  assert.match(text(app.render()), /earlier score was saved/)
  assert.equal(app.workspace().data.grades[0].points, 1)
  assert.equal(editor.input().value, '22')
  assert.equal(editor.close.length, 0)
  await submit()
  assert.equal(app.requests[5].method, 'PUT')
  assert.equal(app.requests[5].body.version, posted.version)
  assert.equal(editor.close[0].points, 22)
})

test('workload in Instructor preview verifies a lost target without switching grants', async (t) => {
  const state = fixture(t, 'instructor')
  const next = changed(state, goal)
  const app = session(t, WorkspaceSession, {
    preview: sid,
    path: '/workload',
    fetch: async (_, options) => {
      if (options.method === 'PUT') return lost()
      return Response.json(app.requests.length === 1 ? state : next)
    },
  })
  await app.ready()
  const workload = mount(Workload, { context: app.workspace })
  button(workload(), 'Edit goal').props.onClick()
  const form = new FormData()
  form.set('target', '24')
  t.mock.method(globalThis, 'FormData', function () {
    return form
  })
  await nodes(workload(), 'form')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual(methods(app), ['GET', 'PUT', 'GET'])
  assert.equal(app.requests[1].body.preview, true)
  assert.equal(app.workspace().data.preferences[target], '24')
  assert.equal(nodes(workload(), 'Modal').length, 0)
  assert.match(text(app.render()), /Changes confirmed/)
})

const iso = (minutes) => new Date(start + minutes * 60000).toISOString()
const recipient = { ...student, id: 'recipient', emailOptIn: true, courseIds: ['extra'] }
const extra = { ...course, id: 'extra', code: 'BIO 202' }
const exam = {
  ...task,
  id: 'final',
  courseId: 'extra',
  title: 'Final',
  kind: 'Exam',
  due: iso(600),
}
const group = [{ studentId: recipient.id, taskId: exam.id, status: 'preview' }]

function mailFixture(t, manual = false) {
  const state = fixture(t, 'instructor')
  state.emailConfigured = true
  const data = state.data
  data.emailEnabled = true
  data.mailManual = manual
  data.mailCourses = ['extra']
  data.students.push(recipient)
  data.courses.push(extra)
  data.tasks.push(exam)
  for (const [id, due, points] of [
    ['past', -1440, 5],
    ['dip', 1, 10],
    ['rise', 2, 2],
  ]) {
    data.tasks.push({ ...task, id, courseId: 'extra', title: id, maxPoints: 10, due: iso(due) })
    data.grades.push({ studentId: recipient.id, taskId: id, points })
  }
  state.mail = reconcile(data, [], false)
  assert.equal(state.mail.length, 1)
  return state
}

// Use the same reservation logic as the Worker. No provider calls are made.
function finalize(state, data, status = 'sent', previous = state.mail) {
  const targets = state.data.mailManual
    ? new Map([[JSON.stringify([recipient.id, exam.id]), 'preview']])
    : undefined
  const mail = reconcile(data, previous, true, undefined, Date.now(), targets, !!targets)
  assert.equal(mail[0].status, 'queued')
  const result = { ...mail[0], status }
  delete result.reservedAt
  if (status === 'failed') result.error = 'Provider unavailable'
  return { ...state, version: state.version + 2, data, mail: [result] }
}

for (const status of ['sent', 'failed']) {
  test(
    'automatic reminder ' + status + ' can confirm only the accompanying exact score',
    async (t) => {
      const state = mailFixture(t)
      const data = changed(state, score).data
      const next = finalize(state, data, status)
      const delta = workspaceUpdate(state.data, data)
      assert.equal(matchesRecordSave(state, next, delta), true)
      for (const alter of [
        (s) => s.version++,
        (s) => s.profile.expiresAt++,
        (s) => s.data.grades[0].points++,
        (s) => {
          s.data.preferences[target] = '24'
        },
        (s) => {
          s.data.mailManual = true
        },
        (s) => s.data.dismissed.push('due:learner:a'),
        (s) => {
          s.mail = []
        },
        (s) => s.mail.push(structuredClone(s.mail[0])),
        (s) => {
          s.mail[0].status = 'queued'
        },
        (s) => {
          s.mail[0].to = 'other@fixture.school'
        },
        (s) => {
          s.mail[0].body += ' changed'
        },
        (s) => {
          s.mail[0].firstAttemptAt = iso(-1)
        },
        (s) => {
          s.mail[0].snapshot.task.id = 'different'
        },
        (s) => {
          delete s.mail[0].snapshot
        },
      ]) {
        const changedReceipt = structuredClone(next)
        alter(changedReceipt)
        assert.equal(matchesRecordSave(state, changedReceipt, delta), false, String(alter))
      }
      const app = session(t, WorkspaceSession, {
        fetch: async (_, options) => {
          if (options.method === 'PUT') return lost()
          return Response.json(app.requests.length === 1 ? state : next)
        },
      })
      await app.ready()
      assert.equal(await save(app, score), true)
      assert.deepEqual(methods(app), ['GET', 'PUT', 'GET'])
      assert.equal(app.workspace().catalog.grades[0].points, 1)
      assert.match(text(app.render()), /Changes confirmed/)
      assert.doesNotMatch(text(app.render()), /accepted by the provider/)
    },
  )
}

test('manual delivery after a clock-only High return requires an exact unique receipt even with a new ID', async (t) => {
  const state = mailFixture(t, true)
  t.mock.timers.tick(60000)
  // A student save during the dip removed the persisted preview.
  const stored = reconcile(state.data, state.mail, false)
  assert.equal(stored.length, 0)
  t.mock.timers.tick(60000)
  state.mail = reconcile(state.data, stored, false, undefined, Date.now(), undefined, true)
  assert.equal(state.mail[0].createdAt, iso(2))
  const next = finalize(state, state.data, 'sent', stored)
  assert.notEqual(next.mail[0].id, state.mail[0].id)
  assert.equal(deliveryReceipt(state, next, group), '1 of 1 accepted by the provider.')
  for (const alter of [
    (s) => s.version++,
    (s) => s.profile.expiresAt++,
    (s) => {
      s.mail[0].status = 'failed'
    },
    (s) => {
      s.mail[0].to = 'other@fixture.school'
    },
    (s) => {
      s.mail[0].createdAt = iso(1)
    },
    (s) => {
      s.mail[0].subject += ' changed'
    },
    (s) => {
      s.mail[0].body += ' changed'
    },
    (s) => {
      delete s.mail[0].firstAttemptAt
    },
    (s) => s.mail.push({ ...s.mail[0], id: 'duplicate' }),
  ]) {
    const changedReceipt = structuredClone(next)
    alter(changedReceipt)
    assert.equal(deliveryReceipt(state, changedReceipt, group), undefined, String(alter))
  }
  for (const status of ['waiting', 'failed']) {
    const retry = structuredClone(state)
    retry.mail[0].status = status
    assert.equal(deliveryReceipt(retry, next, undefined, retry.mail[0].id), undefined)
  }
  const app = session(t, WorkspaceSession, {
    path: '/emails',
    fetch: async (url) => {
      if (url === '/api/send') return lost()
      return Response.json(app.requests.length === 1 ? state : next)
    },
  })
  await app.ready()
  let closed = false
  const review = mount(MailReview, { context: app.workspace })
  const ui = () =>
    review({
      batch: state.mail,
      done: () => {
        closed = true
      },
    })
  const control = button(ui(), 'Send reminder')
  assert.equal(control.props.disabled, false)
  await control.props.onClick()
  assert.equal(closed, true)
  assert.equal(app.workspace().mail[0].status, 'sent')
  assert.match(text(app.render()), /1 of 1 accepted by the provider/)
  assert.deepEqual(methods(app), ['GET', 'POST', 'GET'])
})

test('a manual reminder cannot replay after losing both the acknowledgment and the status check', async (t) => {
  const state = mailFixture(t, true)
  const next = finalize(state, state.data)
  const app = session(t, WorkspaceSession, {
    path: '/emails',
    fetch: async () => {
      if (app.requests.length === 1) return Response.json(state)
      if (app.requests.length < 4) return lost()
      return Response.json(next)
    },
  })
  await app.ready()
  const key = app.revision()
  assert.equal(await app.workspace().sendMail(group), false)
  assert.notEqual(app.revision(), key)
  assert.match(text(app.render()), /Delivery could not be confirmed/)
  assert.equal(await app.workspace().sendMail(group), false)
  assert.deepEqual(methods(app), ['GET', 'POST', 'GET', 'GET'])
  assert.equal(app.workspace().mail[0].status, 'sent')
})

for (const [role, Page, enabled] of [
  ['student', Signals],
  ['instructor', Signals],
  ['instructor', Emails, true],
  ['instructor', Emails, false],
]) {
  const destination = Page === Signals ? 'Details' : enabled ? 'Select' : 'View'
  test(
    role + ' Show more focuses the first new ' + destination + ' control through the final page',
    (t) => {
      const state = fixture(t, role)
      const path = Page === Signals ? '/risk' : '/emails'
      // Only the page is mounted. The session installs the same browser shims.
      session(t, WorkspaceSession, { state, path })
      for (const total of [25, 36]) {
        history.state = {}
        const tasks = Array.from({ length: total }, (_, index) => ({
          ...task,
          id: 'task-' + index,
          title: 'Exercise ' + index,
          due: iso(60 + index),
        }))
        const data = { ...state.data, grades: [], tasks }
        const mail = tasks.map((row, i) => ({
          id: 'message-' + i,
          studentId: sid,
          taskId: row.id,
          to: student.email,
          subject: row.title,
          body: 'Reminder',
          createdAt: iso(-i),
          status: enabled ? 'preview' : 'sent',
        }))
        const context = {
          ...state,
          data,
          view: role,
          student: role === 'student' ? student : undefined,
          scope: { ids: [], match: 'any' },
          risks: calculateRisks(data),
          mail,
          busy: false,
        }
        const focused = []
        const page = mount(Page, {
          context,
          beforeEffects(tree) {
            const tbody = nodes(tree, 'tbody')[0]
            const rows = nodes(tbody, 'tr').map((row, index) => ({
              querySelector(selector) {
                assert.equal(selector, 'input:enabled, button:enabled')
                const target = [...nodes(row, 'input'), ...nodes(row, 'button')].find(
                  (n) => !n.props.disabled,
                )
                return { focus: () => focused.push({ index, target }) }
              },
            }))
            tbody.props.ref.current = { rows }
          },
        })
        const summary = () => {
          const footer = nodes(page(), 'Summary')[0]
          return footer.type(footer.props)
        }
        function count(n) {
          const span = nodes(summary(), 'span')[0]
          assert.equal(span.props['aria-live'], 'polite')
          assert.equal(text(span), n + ' of ' + total)
          assert.equal(nodes(nodes(page(), 'tbody')[0], 'tr').length, n)
        }
        count(12)
        assert.deepEqual(focused, [])
        for (const index of [12, 24]) {
          button(summary(), 'Show more').props.onClick()
          count(Math.min(total, index + 12))
          const last = focused.at(-1)
          assert.equal(last.index, index)
          assert.ok(last.target.props['aria-label'].startsWith(destination))
          if (enabled) last.target.props.onChange({ target: { checked: true } })
          const row = nodes(nodes(page(), 'tbody')[0], 'tr')[index]
          if (enabled) assert.equal(nodes(row, 'input')[0].props.checked, true)
          nodes(row, 'button')[0].props.onClick()
          nodes(page(), 'Modal')[0].props.onClose()
          count(Math.min(total, index + 12))
        }
        assert.equal(nodes(summary(), 'button').length, 0)
        assert.deepEqual(
          focused.map((item) => item.index),
          [12, 24],
        )
        page.unmount()
      }
    },
  )
}
