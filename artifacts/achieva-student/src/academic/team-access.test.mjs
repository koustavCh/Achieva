import assert from 'node:assert/strict'
import test from 'node:test'
import { button, loadInteractive, mount, nodes, text } from './test-render.mjs'

const hooks = loadInteractive()
const { Login } = await import('../Login.tsx')
const { TeamAccess } = await import('../TeamAccess.tsx')
hooks.deregister()

const email = 'test-user@scarletmail.rutgers.edu'
const enter = (view, id, value) =>
  nodes(view(), 'input')
    .find((field) => field.props.id === id)
    .props.onChange({ target: { value } })
const click = (view, name) => button(view(), name).props.onClick()
const submit = (view) => nodes(view(), 'form')[0].props.onSubmit({ preventDefault() {} })
const pair = { instructor: 'fixture-for-instructor', student: 'fixture-for-student' }

function setup(t, reply) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'POST')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers['X-Achieva-Client'], '1')
    requests.push([url, JSON.parse(options.body)])
    return reply(url)
  })
  const access = mount(TeamAccess)
  const events = new EventTarget()
  globalThis.window = events
  let exits = 0
  function onBack() {
    exits++
  }
  t.after(() => {
    access.unmount()
    delete globalThis.window
  })
  return { view: () => access({ onBack }), requests, events, exits: () => exits }
}

test('Team access keeps both role sign-ins and clears stale credentials before recovery', (t) => {
  const login = mount(Login)
  t.after(() => login.unmount())
  const view = () => login({ notice: '', onLogin: assert.fail })
  for (const role of ['Instructor', 'Student']) {
    click(view, role)
    assert.equal(nodes(view(), 'input')[0].props.value, role.toLowerCase())
  }
  enter(view, 'achPassword', 'stale')
  click(view, 'Activate or recover access')
  assert.equal(nodes(view(), 'input').length, 0)
  const access = nodes(view(), 'TeamAccess')[0]
  globalThis.requestAnimationFrame = (fn) => fn()
  t.after(() => {
    delete globalThis.requestAnimationFrame
  })
  access.props.onBack()
  assert.deepEqual(
    nodes(view(), 'input').map((node) => node.props.value),
    ['', ''],
  )
})

test('Team access validates, sends once, verifies leading zeroes and displays both IDs once', async (t) => {
  const { view, requests, events, exits } = setup(t, (url) =>
    Response.json(url.endsWith('/request') ? { ok: true } : { ok: true, ...pair }),
  )
  enter(view, 'teamEmail', 'test-user@notrutgers.edu')
  await submit(view)
  assert.equal(requests.length, 0)
  enter(view, 'teamEmail', email.toUpperCase())
  const form = nodes(view(), 'form')[0]
  const post = () => form.props.onSubmit({ preventDefault() {} })
  await Promise.all([post(), post()])
  assert.deepEqual(requests, [['/api/team/request', { email }]])
  assert.ok(nodes(view(), 'input')[0].props.readOnly)
  assert.match(text(view()), /15 minutes/)
  assert.match(text(view()), /replaces both passwords/)
  enter(view, 'teamCode', '123')
  await submit(view)
  assert.equal(requests.length, 1)
  enter(view, 'teamCode', '0123 4567')
  await submit(view)
  assert.deepEqual(requests[1], ['/api/team/activate', { email, code: '01234567' }])
  const display = nodes(view(), 'IssuedPassword')
  assert.deepEqual(
    display.map(({ props }) => [props.profile, props.password]),
    Object.entries(pair),
  )
  assert.equal(nodes(view(), 'form').length, 0)
  for (const { type, props } of display) {
    const screen = mount(type)
    const input = nodes(screen(props), 'input')[0].props
    assert.equal(input.autoComplete, 'off')
    assert.equal(input.readOnly, true)
    assert.equal(input.value, pair[props.profile])
    const clip = { writeText: t.mock.fn() }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clip })
    await button(screen(props), 'Copy ' + props.profile + ' password').props.onClick()
    assert.deepEqual(clip.writeText.mock.calls[0].arguments, [input.value])
    delete navigator.clipboard
    screen.unmount()
  }
  events.dispatchEvent(new Event('pagehide'))
  assert.equal(exits(), 1)
})

test('Team recovery accepts an existing code and never shows partial credentials or provider diagnostics', async (t) => {
  const { view, requests } = setup(t, () =>
    requests.length === 1
      ? Response.json({ error: 'private provider error' }, { status: 403 })
      : Response.json({ ok: true, instructor: pair.instructor }),
  )
  enter(view, 'teamEmail', email)
  click(view, 'I already have a code')
  enter(view, 'teamCode', '12345678')
  await submit(view)
  assert.equal(requests[0][0], '/api/team/activate')
  assert.doesNotMatch(text(view()), /private provider/)
  assert.match(text(view()), /Check your code/)
  await submit(view)
  assert.equal(nodes(view(), 'IssuedPassword').length, 0)
  assert.match(text(view()), /Request a new code/)
  click(view, 'Change email or request a new code')
  assert.equal(nodes(view(), 'input')[0].props.readOnly, false)
  assert.equal(nodes(view(), 'input').length, 1)
})

test('Unavailable team setup discloses no account information and allows a safe return to login', async (t) => {
  const { view, requests, exits } = setup(t, () =>
    Response.json({ error: 'private server configuration' }, { status: 503 }),
  )
  enter(view, 'teamEmail', email)
  await submit(view)
  assert.equal(requests.length, 1)
  assert.match(text(view()), /Access setup is unavailable/)
  assert.doesNotMatch(text(view()), /private server configuration/)
  assert.equal(nodes(view(), 'input').length, 1)
  assert.equal(nodes(view(), 'IssuedPassword').length, 0)
  click(view, 'Back to sign in')
  assert.equal(exits(), 1)
})

test('An interrupted activation cannot reveal late passwords or retry automatically', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers()
  const { view, requests } = setup(t, () => pending.promise)
  enter(view, 'teamEmail', email)
  click(view, 'I already have a code')
  enter(view, 'teamCode', '00000234')
  const activation = submit(view)
  assert.equal(nodes(view(), 'form')[0].props['aria-busy'], true)
  t.mock.timers.tick(20_001)
  await activation
  pending.resolve(Response.json({ ok: true, ...pair }))
  await new Promise((resolve) => setImmediate(resolve))
  assert.match(text(view()), /Activation could not be confirmed/)
  assert.equal(nodes(view(), 'form')[0].props['aria-busy'], false)
  assert.equal(nodes(view(), 'IssuedPassword').length, 0)
  assert.equal(requests.length, 1)
})
