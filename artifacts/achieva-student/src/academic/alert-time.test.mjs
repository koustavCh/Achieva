import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { alertsFor, unreadAlerts } from './plan-actions.ts'
import { deadlineWarning, editorTime, sessionWhen } from './planner-time.ts'
import { nextWorkspaceTick } from './workspace-clock.ts'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents({ 'Planner.tsx': 'EditItem' })
const { Context } = await import('./workspace.tsx')
const { EditItem } = await import('./Planner.tsx')
loader.deregister()

function zone(t, name) {
  const old = process.env.TZ
  process.env.TZ = name
  t.after(() => {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  })
}

const student = { id: 's', courseIds: ['c'] }
const data = {
  students: [student],
  courses: [{ id: 'c', code: 'BIO', name: 'Biology' }],
  tasks: [],
  plans: [],
  reminders: [],
  grades: [],
  completed: {},
  dismissed: [],
}
const record = { id: 'r', title: 'Review', studentId: 's', courseId: 'c' }

test('the next wake-up, alert row and bell agree at the exact scheduled instant', () => {
  const now = +new Date(2027, 0, 12, 12)
  const reminders = [59000, 1000, 14250].map((delay, i) => ({
    ...record,
    id: String(i),
    read: i === 1,
    at: new Date(now + delay).toISOString(),
  }))
  const w = { ...data, reminders }
  const next = nextWorkspaceTick([], now, [], reminders)
  assert.equal(next, now + 14250)
  for (const at of [next - 1, next, next + 1]) {
    const row = alertsFor(w, student.id, [], at).find((r) => r.id === '2')
    assert.equal(row.later, at < next)
    assert.equal(unreadAlerts(w, student.id, [], at), Number(at >= next))
  }
  assert.equal(nextWorkspaceTick([], next, [], reminders), now + 59000)
  const task = { due: new Date(now + 5000).toISOString() }
  assert.equal(nextWorkspaceTick([task], now, [], reminders), now + 5000)
})

test('time labels distinguish both occurrences and include the local year and zone', (t) => {
  zone(t, 'America/New_York')
  assert.match(sessionWhen('2027-11-07T05:30Z'), /2027.*1:30.*EDT/)
  assert.match(sessionWhen('2027-11-07T06:30Z'), /2027.*1:30.*EST/)
  assert.match(sessionWhen('2028-01-01T01:30Z'), /2027.*8:30.*EST/)
})

test('minute edits also preserve the later occurrence across a half-hour clock change', (t) => {
  zone(t, 'Australia/Lord_Howe')
  const changed = editorTime('2026-04-05T01:50', '2026-04-04T15:15:00Z')
  assert.equal(changed.toISOString(), '2026-04-04T15:20:00.000Z')
})

test('an alert exactly at the deadline is distinct from a session starting or ending there', () => {
  const due = Date.parse('2027-02-01T11:00Z')
  assert.equal(deadlineWarning(due - 1, 0, due), '')
  assert.equal(deadlineWarning(due, 0, due), 'This alert is set for the deadline.')
  assert.match(deadlineWarning(due + 1, 0, due), /after the deadline/)
  assert.match(deadlineWarning(due, 15, due), /session starts/)
  assert.equal(deadlineWarning(due - 900000, 15, due), '')
})

function field(node, matches) {
  if (!node?.props) return
  if (matches(node)) return node.props
  for (const child of [node.props.children].flat(Infinity)) {
    const found = field(child, matches)
    if (found) return found
  }
}

for (const type of ['reminder', 'plan']) {
  test(
    type + ' keeps the chosen autumn hour through minute edits and a device zone change',
    async (t) => {
      zone(t, 'America/New_York')
      const isPlan = type === 'plan'
      const first = '2027-11-07T05:30:00.000Z'
      const second = '2027-11-07T06:30:00.000Z'
      const item = isPlan
        ? { ...record, start: first, minutes: 45, done: false }
        : { ...record, at: first, read: false }
      const workspace = { ...data, [isPlan ? 'plans' : 'reminders']: [item] }
      const saved = structuredClone(workspace)
      const value = { data: workspace, scope: { ids: [] }, save: (update) => update(saved) }
      let submit
      // Exercise the editor's own change and submit handlers. Render-phase updates
      // keep the same React hook state without mounting the browser dialog.
      function Probe() {
        const [step, advance] = useState(0)
        const modal = EditItem({ student, editor: { type, item }, close: () => {} })
        const local = field(modal, (n) => n.props.type === 'datetime-local')
        const choice = field(modal, (n) => n.type === 'select' && n.props.value?.endsWith('Z'))
        if (step === 0) {
          assert.equal(choice.value, first)
          choice.onChange({ target: { value: second } })
        } else if (step === 1) {
          assert.equal(choice.value, second)
          local.onChange({ target: { value: '2027-11-07T01:50' } })
        } else if (step === 2) {
          assert.equal(choice.value, '2027-11-07T06:50:00.000Z')
          process.env.TZ = 'America/Los_Angeles'
        } else {
          assert.equal(local.value, '2027-11-06T23:50')
          assert.equal(choice, undefined)
          submit = field(modal, (n) => n.type === 'form').onSubmit
          return null
        }
        advance(step + 1)
        return null
      }
      renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(Probe)))
      await submit({ preventDefault() {} })
      const instant = isPlan ? saved.plans[0].start : saved.reminders[0].at
      assert.equal(instant, '2027-11-07T06:50:00.000Z')
    },
  )
}
