import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { nextWorkspaceTick } from './workspace-clock.ts'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents()
const { Context, Modal } = await import('./workspace.tsx')
const { Emails } = await import('./Signals.tsx')
const { MailReview, deliveryBlock } = await import('./MailReview.tsx')
loader.deregister()

const now = Date.parse('2027-03-01T16:00:00Z')
const until = now + 12875
const iso = (ms) => new Date(ms).toISOString()
const who = {
  id: 's',
  name: 'Reader',
  email: 's@fixture.school',
  emailOptIn: true,
  courseIds: ['c'],
}
const task = {
  id: 't',
  courseId: 'c',
  due: iso(now + 3600000),
  title: 'Quiz',
  kind: 'Quiz',
  maxPoints: 20,
}
const message = {
  id: 'm',
  studentId: who.id,
  taskId: task.id,
  to: who.email,
  subject: 'Study prompt',
  body: 'Read chapter 1',
  createdAt: iso(now),
}

function setup(t, status) {
  t.mock.timers.enable({ apis: ['Date'], now })
  globalThis.history = { state: {} }
  t.after(() => {
    delete globalThis.history
  })
  return {
    data: {
      courses: [{ id: 'c', code: 'CS 301', name: 'Algorithms' }],
      students: [who],
      tasks: [task],
      completed: {},
      grades: [],
      emailEnabled: true,
      mailManual: true,
    },
    scope: { ids: [], match: 'any' },
    view: 'instructor',
    emailConfigured: true,
    risks: [{ studentId: who.id, taskId: task.id, level: 'High', probability: 0.8, priorCount: 1 }],
    mail: [{ ...message, status, retryAfter: until }],
    sendMail: () => assert.fail('A clock update must not send mail'),
    retryMail: () => assert.fail('A clock update must not retry'),
  }
}

function find(node, match) {
  if (!node?.props) return
  if (match(node)) return node.props
  for (const child of [node.props.children].flat(Infinity)) {
    const props = find(child, match)
    if (props) return props
  }
}

function render(value, screen) {
  return renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(screen)))
}

// Drive the real view and retry handlers, rendering only the modal contents to avoid a browser portal.
function details(onConfirm) {
  return function Probe() {
    const [step, next] = useState(0)
    const page = Emails()
    if (step === 0)
      find(page, (n) => n.props['aria-label']?.startsWith('View message for ')).onClick()
    else if (onConfirm && step === 1) {
      find(
        page,
        (n) => n.type === 'button' && [n.props.children].flat().includes(' Retry'),
      ).onClick()
      onConfirm()
    } else return find(page, (n) => n.type === Modal).children
    next(step + 1)
    return null
  }
}

for (const status of ['waiting', 'preview', 'failed']) {
  test(status + ' reminders respect the provider pause and release exactly at expiry', (t) => {
    const w = setup(t, status)
    const row = { m: w.mail[0], task, who }
    assert.equal(nextWorkspaceTick([], now, w.mail), until)
    assert.equal(nextWorkspaceTick([], now, w.mail, [{ at: iso(now + 5000) }]), now + 5000)
    t.mock.timers.tick(until - now - 1)
    assert.match(deliveryBlock(row, undefined, Date.now()), /sending limit/)
    const held = render(w, Emails)
    assert.match(held, /Provider limit/)
    assert.match(held, /class="mailTick"[^>]*disabled/)
    const detail = render(w, details())
    assert.match(detail, /Wait until .*:13 /)
    assert.doesNotMatch(detail, /Review and send| Retry<\/button>/)
    if (status !== 'failed') assert.match(detail, /disabled=""[^>]*>.*Review reminder/)
    t.mock.timers.tick(1)
    assert.equal(deliveryBlock(row, undefined, Date.now()), null)
    assert.equal(nextWorkspaceTick([], until, w.mail), until + 60000)
    const ready = render(w, details())
    assert.doesNotMatch(ready, /Provider limit|sending limit/)
    assert.match(ready, status === 'failed' ? / Retry<\/button>/ : /Review and send/)
    if (status !== 'failed') assert.doesNotMatch(render(w, Emails), /class="mailTick"[^>]*disabled/)
  })
}

test('a current outbox hold overrides the snapshot in an already open review', (t) => {
  const w = setup(t, 'waiting')
  const batch = [{ ...message, status: 'waiting' }]
  const review = () => render(w, () => MailReview({ batch }).props.children)
  assert.match(review(), /sending limit/)
  assert.match(review(), /disabled="">Send reminder/)
  w.mail = [{ ...w.mail[0], retryAfter: until + 5000 }]
  t.mock.timers.tick(until - now)
  assert.match(review(), /disabled="">Send reminder/)
  t.mock.timers.tick(5000)
  assert.doesNotMatch(review(), /disabled="">Send reminder|sending limit/)
  assert.match(review(), /Confirm to send/)
})

test('an already open retry confirmation observes a newly received hold', (t) => {
  const w = setup(t, 'failed')
  delete w.mail[0].retryAfter
  const confirm = () =>
    render(
      w,
      details(() => {
        w.mail = [{ ...w.mail[0], retryAfter: until }]
      }),
    )
  const held = confirm()
  assert.match(held, /sending limit/)
  assert.match(held, /disabled="">Send again/)
  t.mock.timers.tick(until - now)
  const ready = confirm()
  assert.match(ready, /Send again/)
  assert.doesNotMatch(ready, /sending limit|disabled="">Send again/)
})

test('a provider hold cannot reopen a closed retry or bypass a deadline', (t) => {
  const w = setup(t, 'failed')
  const m = { ...w.mail[0], firstAttemptAt: iso(until - 23 * 3600000) }
  assert.match(deliveryBlock({ m, task, who }, undefined, until), /closed/)
  assert.match(
    deliveryBlock({ m, task: { ...task, due: iso(until) }, who }, undefined, until),
    /deadline/,
  )
  for (const status of ['sent', 'queued']) {
    const entry = { ...m, status, reservedAt: now }
    assert.equal(nextWorkspaceTick([], now, [entry]), now + 60000)
  }
})
