import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { localDatabase, migrateLocal } from '../../server/local-db.mjs'
import { button, loadInteractive, mount, nodes, session, text, until } from './test-render.mjs'

const loader = loadInteractive({ 'App.tsx': 'WorkspaceSession' })
const { WorkspaceSession } = await import('../App.tsx')
const { PrivateInbox } = await import('./PrivateInbox.tsx')
const { MailReview } = await import('./MailReview.tsx')
const { MailSettings } = await import('./MailSettings.tsx')
const { handleApi } = await import('../../server/api.ts')
const { openProfile } = await import('../../server/profiles.ts')
loader.deregister()

const mailbox = 'alerts@notify.example.org'
const draft = 'Private reply to the learner'
const id = '02ed0f61-de5e-4003-816b-43a1544c4823'
const path = '/api/inbox/' + id + '/reply'

async function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = {
    DB: localDatabase(db),
    ACHIEVA_INBOX_OWNER: 'owner',
    RESEND_API_KEY: 'test-send',
    RESEND_INBOX_API_KEY: 'test-read',
    ACHIEVA_INBOX_WRAP_KEY: Buffer.alloc(32, 17).toString('base64'),
    ALERT_FROM: mailbox,
  }
  const owner = await openProfile(env.DB, 'owner', 'instructor', '')
  const pupil = await openProfile(env.DB, 'owner', 'student', 'st-01')
  const message = {
    id,
    subject: 'Office hours',
    created_at: new Date().toISOString(),
    from: 'Learner <learner@example.org>',
    to: [mailbox],
    text: 'When are you free?',
  }
  const provider = { sends: [], fail: false }
  const transport = {}
  const api = (url, options) =>
    handleApi(new Request('https://fixture.invalid' + url, options), env, 'owner', 'Instructor')
  const app = session(t, WorkspaceSession, {
    path: '/emails',
    token: owner.token,
    async fetch(url, options) {
      if (url.startsWith('/api/')) {
        if (transport.intercept) return transport.intercept(url, options, api)
        return api(url, options)
      }
      if (url === 'https://api.resend.com/emails/receiving/' + id + '?html_format=cid')
        return Response.json(message)
      if (url.startsWith('https://api.resend.com/emails/receiving?'))
        return Response.json({ data: [message], has_more: false })
      assert.equal(url, 'https://api.resend.com/emails')
      provider.sends.push({ body: options.body, key: options.headers['Idempotency-Key'] })
      if (provider.limit)
        return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      if (provider.fail) throw new TypeError('Unknown delivery outcome')
      return Response.json({ id: 'accepted' })
    },
  })
  const old = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = (callback) => callback()
  t.after(() => {
    if (old === undefined) delete globalThis.requestAnimationFrame
    else globalThis.requestAnimationFrame = old
  })
  await app.ready()
  const context = app.workspace
  const writes = []
  const store = sessionStorage.setItem
  t.mock.method(sessionStorage, 'setItem', (key, value) => {
    writes.push([key, value])
    store(key, value)
  })
  async function conflict() {
    // The student's study reminder races an unrelated instructor setting.
    const { version } = context()
    const reminder = {
      id: 'personal-' + version,
      studentId: 'st-01',
      title: 'Review notes',
      at: new Date(Date.now() + 60_000).toISOString(),
      read: false,
    }
    const result = await api('/api/state', {
      method: 'PUT',
      headers: { 'X-Achieva-Profile': pupil.token },
      body: JSON.stringify({
        version,
        changes: { fields: { reminders: [reminder] }, grades: [] },
      }),
    })
    assert.equal(result.status, 200)
    const personal = await result.json()
    assert.deepEqual(personal.mail, [])
    assert.ok(!JSON.stringify(personal).includes(draft))
    const previous = app.revision()
    assert.equal(
      await context().save((data) => {
        data.mailManual = !data.mailManual
      }),
      false,
    )
    assert.equal(context().version, version + 1)
    assert.notEqual(app.revision(), previous)
    for (const data of [writes, history.state, context().catalog, context().mail])
      assert.ok(!JSON.stringify(data).includes(draft))
  }

  // A conflict remounts the shell. Re-enter through the real
  // connection check, mailbox list, thread reader and composer callbacks.
  const mounted = []
  function mountChild(component) {
    const render = mount(component, { context })
    mounted.push(render)
    return render
  }
  function close() {
    for (const render of mounted.splice(0).reverse()) render.unmount()
  }
  t.after(close)
  async function open() {
    close()
    const connection = mountChild(PrivateInbox)
    await until(() => nodes(connection(), 'Inbox').length || nodes(connection(), 'form').length)
    if (nodes(connection(), 'form').length) return null
    const inbox = mountChild(nodes(connection(), 'Inbox')[0].type)
    const list = mountChild(inbox().type)
    const row = () => nodes(list(), 'button').find((el) => el.props.className === 'ibRow')
    await until(row)
    row().props.onClick()
    const reader = () => nodes(list(), 'Reader')[0]
    const read = mountChild(reader().type)
    const thread = () => read(reader().props)
    const editor = () => nodes(thread(), 'Composer')[0]
    await until(editor)
    const composer = mountChild(editor().type)
    const view = () => composer(editor().props)
    const textarea = () => nodes(view(), 'textarea')[0]
    const click = (label) => button(view(), label).props.onClick()
    function write(value = draft) {
      if (!textarea()) click('Reply')
      textarea().props.onChange({ target: { value } })
    }
    return { row, thread, click, textarea, view, write }
  }
  return {
    app,
    context,
    open,
    close,
    conflict,
    env,
    message,
    provider,
    writes,
    transport,
    api,
    owner,
    pupil,
  }
}

test('a student save conflict keeps the private reply text and original retry, never its approval', async (t) => {
  const { app, open, conflict, context, provider } = await setup(t)
  let inbox = await open()
  inbox.write()
  inbox.click('Review reply')
  await conflict()
  inbox = await open()
  assert.equal(inbox.textarea().props.value, draft)
  assert.match(text(inbox.row()), /Draft/)
  assert.equal(nodes(inbox.view(), 'Modal').length, 0)
  assert.equal(provider.sends.length, 0)
  assert.ok(!JSON.stringify(app.requests).includes(draft))

  provider.fail = true
  inbox.click('Review reply')
  await inbox.click('Send reply')
  assert.equal(provider.sends.length, 1)
  const request = app.requests.find((item) => item.url === path).body
  assert.equal(provider.sends[0].key, 'achieva-inbox/' + request.requestId)
  await conflict()
  inbox = await open()
  assert.match(text(inbox.row()), /Send unconfirmed/)
  assert.equal(inbox.textarea().props.value, draft)
  assert.equal(nodes(inbox.view(), 'Modal').length, 0)
  assert.deepEqual(context().inboxDrafts.drafts.get(id).attempt, request)
  provider.fail = false
  inbox.click('Review reply')
  assert.equal(provider.sends.length, 1)
  await inbox.click('Retry reply')
  assert.equal(provider.sends.length, 2)
  assert.deepEqual(provider.sends[1], provider.sends[0])
  assert.equal(context().inboxDrafts.drafts.size, 0)
  assert.doesNotMatch(text(inbox.row()), /Draft|Send unconfirmed/)
  assert.match(text(inbox.thread()), /Reply accepted/)
})

test('an altered thread never offers to retry the restored request or submit its duplicate', async (t) => {
  const { open, provider, message, conflict } = await setup(t)
  let inbox = await open()
  provider.fail = true
  inbox.write()
  inbox.click('Review reply')
  await inbox.click('Send reply')
  message.subject = 'Changed while closed'
  await conflict()
  inbox = await open()
  assert.match(text(inbox.thread()), /could not be verified/)
  assert.doesNotMatch(text(inbox.thread()), /Reopen reply/)
  inbox.click('Review reply')
  assert.match(text(inbox.view()), /could not be verified/)
  assert.equal(nodes(inbox.view(), 'Modal').length, 0)
  assert.equal(provider.sends.length, 1)
})

test('a receipt arriving during a conflict clears only the confirmed draft without resending', async (t) => {
  const { context, open, conflict, provider } = await setup(t)
  let inbox = await open()
  inbox.write()
  inbox.click('Review reply')
  const request = context().inboxDrafts.drafts.get(id).attempt
  await context().inboxRequest(path, { body: request })
  await conflict()
  inbox = await open()
  assert.match(text(inbox.thread()), /Reply accepted/)
  assert.equal(inbox.textarea(), undefined)
  assert.equal(context().inboxDrafts.drafts.size, 0)
  assert.equal(provider.sends.length, 1)

  inbox.write('First version')
  inbox.click('Review reply')
  const next = context().inboxDrafts.drafts.get(id).attempt
  inbox.click('Edit reply')
  inbox.write('Revised version')
  await context().inboxRequest(path, { body: next })
  await conflict()
  inbox = await open()
  assert.match(text(inbox.thread()), /Reply accepted/)
  assert.equal(inbox.textarea().props.value, 'Revised version')
  assert.equal(context().inboxDrafts.drafts.get(id).attempt, undefined)
  assert.equal(provider.sends.length, 2)
})

test('inbox drafts cannot cross mailbox, connection, route or student preview boundaries', async (t) => {
  const { open, close, context, conflict, env, message, provider } = await setup(t)
  let inbox = await open()
  inbox.write()
  await conflict()
  env.ALERT_FROM = 'other@notify.example.org'
  message.to = [env.ALERT_FROM]
  inbox = await open()
  assert.equal(context().inboxDrafts.mailbox, env.ALERT_FROM)
  assert.equal(inbox.textarea(), undefined)
  assert.doesNotMatch(text(inbox.row()), /Draft/)
  inbox.write()
  delete env.RESEND_INBOX_API_KEY
  assert.equal(await open(), null)
  assert.equal(context().inboxDrafts.drafts.size, 0)
  env.RESEND_INBOX_API_KEY = 'test-read'
  inbox = await open()
  inbox.write()
  close()
  context().navigate('/risk')
  assert.equal(context().inboxDrafts, undefined)
  context().navigate('/emails')
  inbox = await open()
  assert.equal(inbox.textarea(), undefined)
  inbox.write()
  close()
  context().switchView('student', 'st-01')
  assert.equal(context().view, 'student')
  assert.equal(context().inboxDrafts, undefined)
  await assert.rejects(context().inboxRequest('/api/inbox'), /instructor inbox/)
  context().switchView('instructor')
  context().navigate('/emails')
  assert.equal(context().inboxDrafts.drafts.size, 0)
  assert.equal(provider.sends.length, 0)
})

test('signing out and reopening the same mailbox with a fresh grant never restores a private draft', async (t) => {
  const { app, context, open, close, env, writes } = await setup(t)
  const inbox = await open()
  inbox.write()
  close()
  const previous = context().inboxDrafts
  assert.equal(previous.drafts.size, 1)
  await nodes(app.render(), 'Shell')[0].props.logout()
  assert.equal(app.leaves.length, 1)
  assert.ok(!JSON.stringify(writes).includes(draft))
  assert.ok(!JSON.stringify(history.state).includes(draft))
  const grant = await openProfile(env.DB, 'owner', 'instructor', '')
  sessionStorage.setItem('ach-profile-grant', grant.token)
  const fresh = mount(WorkspaceSession)
  const leave = () => assert.fail('Unexpected logout')
  const restored = () => fresh({ token: grant.token, leave }).props.value
  try {
    await until(restored)
    assert.notEqual(restored().inboxDrafts, previous)
    assert.equal(restored().inboxDrafts.drafts.size, 0)
    assert.ok(!JSON.stringify(app.requests).includes(draft))
  } finally {
    fresh.unmount()
  }
})

for (const stall of ['headers', 'body', 'receipt']) {
  test(
    'reply stalled at ' + stall + ' checks once and never automatically repeats a send',
    async (t) => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
      const { context, open, transport, provider } = await setup(t)
      const inbox = await open()
      inbox.write()
      inbox.click('Review reply')
      const request = context().inboxDrafts.drafts.get(id).attempt
      const late = Promise.withResolvers()
      let signal
      let parsing = false
      let reads = 0
      let writes = 0
      transport.intercept = async (url, options, api) => {
        if (url === path) {
          writes++
          signal = options.signal
          if (stall === 'headers') return late.promise
          if (stall === 'receipt') {
            const result = await api(url, options)
            assert.equal(result.status, 200)
          }
          return {
            status: 200,
            ok: true,
            json: () => {
              parsing = true
              return late.promise
            },
          }
        }
        if (url === '/api/inbox/' + id) reads++
        return api(url, options)
      }
      const sending = inbox.click('Send reply')
      if (stall !== 'headers') await until(() => parsing)
      await setImmediate()
      assert.equal(button(inbox.view(), 'Edit reply').props.disabled, true)
      t.mock.timers.tick(30_001)
      assert.ok(signal.aborted)
      await sending
      assert.equal(writes, 1)
      assert.equal(reads, 1)
      if (stall === 'receipt') {
        assert.match(text(inbox.thread()), /Reply accepted/)
        assert.equal(context().inboxDrafts.drafts.size, 0)
        assert.equal(provider.sends.length, 1)
      } else {
        assert.equal(button(inbox.view(), 'Edit reply').props.disabled, false)
        assert.match(text(inbox.view()), /could not be confirmed/)
        inbox.click('Edit reply')
        assert.equal(inbox.textarea().props.value, draft)
        assert.deepEqual(context().inboxDrafts.drafts.get(id).attempt, request)
        assert.equal(provider.sends.length, 0)
      }
      late.resolve(stall === 'headers' ? Response.json(request) : request)
      await setImmediate()
      assert.equal(writes, 1)
      assert.equal(reads, 1)
      assert.equal(nodes(inbox.view(), 'Modal').length, 0)
    },
  )
}

test('another tab reserving the same reply requires a fresh review of its original request', async (t) => {
  const { context, open, provider } = await setup(t)
  const inbox = await open()
  inbox.write()
  inbox.click('Review reply')
  const attempt = () => context().inboxDrafts.drafts.get(id).attempt
  const other = { ...attempt(), requestId: crypto.randomUUID() }
  provider.fail = true
  await assert.rejects(context().inboxRequest(path, { body: other }), /confirmed/)
  provider.fail = false
  await inbox.click('Send reply')
  assert.equal(nodes(inbox.view(), 'Modal').length, 0)
  assert.match(text(inbox.view()), /matching attempt/)
  assert.equal(inbox.textarea().props.value, draft)
  assert.notEqual(attempt().requestId, other.requestId)
  inbox.click('Review reply')
  assert.doesNotMatch(text(inbox.view()), /matching attempt/)
  assert.deepEqual(attempt(), other)
  assert.equal(provider.sends.length, 1)
  await inbox.click('Retry reply')
  assert.equal(provider.sends.length, 2)
  assert.deepEqual(provider.sends[0], provider.sends[1])
  assert.match(text(inbox.thread()), /Reply accepted/)
})

for (const source of ['owner test', 'open editor', 'quiet tab', 'manual send']) {
  test(
    'provider pause from ' + source + ' updates controls without a workspace edit',
    async (t) => {
      const { api, owner, pupil, context, env, provider } = await setup(t)
      // Keep the in-memory grants active while advancing only the hold interval.
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
      env.ACHIEVA_TEST_TO = 'owner@fixture.school'
      const edit = await context().save((data) => {
        data.courses.push({
          id: 'c',
          code: 'C',
          name: 'Logic',
          instructor: 'Instructor',
          section: 'A',
          room: '1',
          color: 'blue',
        })
        data.students.push({
          id: 's',
          name: 'Test learner',
          email: 'person@fixture.school',
          year: 'Year 2',
          courseIds: ['c'],
          emailOptIn: true,
        })
        data.tasks.push(
          {
            id: 'past',
            courseId: 'c',
            title: 'Quiz',
            kind: 'Quiz',
            due: new Date(Date.now() - 86400000).toISOString(),
            maxPoints: 10,
          },
          {
            id: 'new',
            courseId: 'c',
            title: 'Exam',
            kind: 'Exam',
            due: new Date(Date.now() + 86400000).toISOString(),
            maxPoints: 100,
          },
        )
        data.emailEnabled = true
        data.mailManual = true
        data.mailCourses = ['c']
      })
      assert.equal(edit, true)
      assert.ok(
        await context().save((data) =>
          data.grades.push({ studentId: 's', taskId: 'past', points: 1 }),
        ),
      )
      const review = mount(MailReview, { context })
      const settings = mount(MailSettings, { context })
      t.after(() => {
        review.unmount()
        settings.unmount()
      })
      const version = context().version
      const batch = context().mail.filter((m) => m.studentId === 's' && m.taskId === 'new')
      assert.equal(batch.length, 1)
      const inspect = () =>
        review({ batch, close() {}, done: () => assert.fail('Unexpected acceptance') })
      const send = () => button(inspect(), 'Send reminder').props
      const testButton = () => button(settings({ close() {} }), 'Send test email').props
      assert.equal(send().disabled, false)
      assert.equal(testButton().disabled, false)
      const headers = { 'X-Achieva-Profile': owner.token }
      provider.limit = true
      const started = Date.now()
      if (source === 'owner test') {
        await assert.rejects(context().testDelivery(), /429/)
      } else {
        const result = await api('/api/test-delivery', { method: 'POST', headers, body: '{}' })
        assert.equal(result.status, 429)
        if (source === 'manual send') {
          await send().onClick()
        } else {
          // Wake the current watcher's next conditional read while preserving an editor.
          const timers = []
          window.setTimeout = (fn, delay) => {
            if (delay === 100) timers.push(fn)
            return 1
          }
          document.querySelector = () => (source === 'open editor' ? {} : null)
          window.dispatchEvent(new Event('focus'))
          assert.equal(timers.length, 1)
          await timers[0]()
        }
      }
      assert.equal(context().version, version)
      assert.equal(context().providerHold, started + 60_000)
      assert.equal(send().disabled, true)
      assert.equal(testButton().disabled, true)
      assert.match(text(inspect()), /sending limit/)
      const student = await api('/api/state?since=' + version, {
        headers: { 'X-Achieva-Profile': pupil.token },
      })
      assert.equal(student.status, 204)
      assert.equal(student.headers.get('X-Achieva-Mail-Hold'), null)
      t.mock.timers.tick(59_999)
      assert.equal(send().disabled, true)
      t.mock.timers.tick(1)
      assert.equal(send().disabled, false)
      assert.equal(testButton().disabled, false)
      assert.equal(provider.sends.length, 1)
      assert.equal(JSON.parse(provider.sends[0].body).to[0], env.ACHIEVA_TEST_TO)
    },
  )
}
