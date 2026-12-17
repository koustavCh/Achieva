import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { button, loadInteractive, mount, nodes, session, text, until } from './test-render.mjs'
import { storedProfile } from './profile-client.ts'

const loader = loadInteractive()
const { default: App } = await import('../App.tsx')
const { Login } = await import('../Login.tsx')
const { seedData } = await import('./seed.ts')
loader.deregister()

// Ignore cancellation and resolve late to catch stale grants entering a new session.
function stalled(t, phase) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const late = Promise.withResolvers()
  return {
    response:
      phase === 'headers' ? late.promise : { ok: true, status: 200, json: () => late.promise },
    resolve: (data) => late.resolve(phase === 'headers' ? Response.json(data) : data),
  }
}

for (const phase of ['headers', 'JSON']) {
  test(
    'sign-in stalled at ' + phase + ' permits a fresh login and ignores the late grant',
    async (t) => {
      const late = stalled(t, phase)
      const tokens = []
      const calls = []
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push({ url, signal: options.signal })
        return calls.length === 1 ? late.response : Response.json({ token: 'fresh' })
      })
      const login = mount(Login)
      t.after(() => login.unmount())
      const view = () => login({ notice: '', onLogin: (token) => tokens.push(token) })
      const form = () => nodes(view(), 'form')[0].props
      const password = () => nodes(view(), 'input')[1].props
      const event = { preventDefault() {} }
      button(view(), 'Student').props.onClick()
      password().onChange({ target: { value: 'fixture' } })
      const submit = form().onSubmit
      const attempt = submit(event)
      void submit(event)
      await setImmediate()
      assert.equal(calls.length, 1)
      assert.equal(calls[0].url, '/api/login')
      assert.equal(form()['aria-busy'], true)
      t.mock.timers.tick(20_001)
      assert.ok(calls[0].signal.aborted)
      await attempt
      assert.equal(form()['aria-busy'], false)
      assert.equal(password().value, '')
      assert.match(text(view()), /Sign-in could not be confirmed/)
      assert.deepEqual(tokens, [])
      password().onChange({ target: { value: 'retry' } })
      await form().onSubmit(event)
      late.resolve({ token: 'stale' })
      await setImmediate()
      assert.deepEqual(tokens, ['fresh'])
      assert.equal(calls.length, 2)
    },
  )

  test(
    'sign-out stalled at ' + phase + ' removes the tab grant and warns about revocation',
    async (t) => {
      const late = stalled(t, phase)
      const snapshot = {
        profile: { role: 'instructor', studentId: '', expiresAt: Date.now() + 3600_000 },
        version: 1,
        data: seedData(),
        mail: [],
        emailConfigured: false,
        ownerName: 'Instructor',
      }
      const app = session(t, App, {
        fetch: async (url) => {
          assert.ok(url === '/api/state' || url === '/api/logout')
          return url === '/api/logout' ? late.response : Response.json(snapshot)
        },
      })
      const screen = app.render()
      const workspace = mount(screen.type)
      try {
        const view = () => workspace(screen.props)
        await until(() => view().props.value)
        const logout = nodes(view(), 'Shell')[0].props.logout
        const done = logout()
        void logout()
        await setImmediate()
        assert.equal(view().props.value.busy, true)
        const posts = app.requests.filter((r) => r.method === 'POST')
        assert.deepEqual(
          posts.map((r) => r.url),
          ['/api/logout'],
        )
        t.mock.timers.tick(20_001)
        assert.ok(posts[0].signal.aborted)
        await done
        assert.equal(storedProfile(), '')
        assert.equal(location.pathname, '/login')
        assert.equal(app.render().type, Login)
        assert.match(app.render().props.notice, /Server sign-out is unconfirmed/)
        late.resolve({ ok: true })
        await setImmediate()
        assert.equal(storedProfile(), '')
        assert.equal(app.render().type, Login)
        assert.match(app.render().props.notice, /unconfirmed/)
      } finally {
        workspace.unmount()
      }
    },
  )
}
