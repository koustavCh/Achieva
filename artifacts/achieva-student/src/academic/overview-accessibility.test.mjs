import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { cloneElement, createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Area, AreaChart, Tooltip } from 'recharts'
import { loadComponents } from './test-components.mjs'

// Server rendering skips effects. Capture just the workspace hook's listeners
// so we can dispatch keyboard and focus events without a browser.
const effectsModule =
  'data:text/javascript,' +
  encodeURIComponent(`
  export * from '${import.meta.resolve('react')}'
  export const effects = []
  export const useEffect = fn => effects.push(fn)
`)
const { effects } = await import(effectsModule)
const loader = loadComponents({
  'App.tsx': 'Shell',
  'Overview.tsx': 'Chart, AddMenu, Upcoming, UpcomingList',
  'Planner.tsx': 'EditItem',
})
const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (ctx.parentURL?.endsWith('/workspace.tsx') && name === 'react')
      return { shortCircuit: true, url: effectsModule }
    if (ctx.parentURL?.endsWith('.ts') && name.startsWith('.') && !name.endsWith('.ts'))
      name += '.ts'
    return next(name, ctx)
  },
})
const { Context } = await import('./workspace.tsx')
const { Shell } = await import('../App.tsx')
const { Overview, Chart, AddMenu, Upcoming, UpcomingList } = await import('./Overview.tsx')
const { CourseFilter } = await import('./CourseFilter.tsx')
const { EditItem } = await import('./Planner.tsx')
hooks.deregister()
loader.deregister()

const now = new Date(2026, 11, 14, 12).getTime()
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const student = { id: 's', name: 'Renée 𠮷田', courseIds: ['a', 'b'] }
  const task = {
    id: 'q',
    kind: 'Quiz',
    title: 'Quiz',
    due: new Date(now).toISOString(),
    courseId: 'a',
    maxPoints: 20,
  }
  const data = {
    students: [student],
    courses: [
      { id: 'a', code: 'CS 301', name: 'Algorithms' },
      { id: 'b', code: 'BIO 115', name: 'Biology' },
    ],
    tasks: [task, { ...task, id: 'r', title: 'Reading' }],
    plans: [],
    reminders: [],
    completed: {},
    grades: [],
    dismissed: [],
    preferences: {},
  }
  return {
    data,
    catalog: data,
    view: 'instructor',
    profile: { role: 'instructor' },
    mail: [],
    scope: { ids: [], match: 'any' },
    risks: [{ studentId: 's', taskId: 'q', probability: 0.9, level: 'High' }],
  }
}
function render(w, component, props) {
  return renderToStaticMarkup(
    createElement(Context.Provider, { value: w }, createElement(component, props)),
  )
}
function elements(tree, type) {
  if (!tree?.props) return []
  return [
    ...(tree.type === type ? [tree] : []),
    ...[tree.props.children].flat(Infinity).flatMap((child) => elements(child, type)),
  ]
}
const change = (control, value) => control.props.onChange({ target: { value } })

test('both grade charts are focusable and disclose the plotted weeks, types and exact tooltip values', (t) => {
  const w = fixture(t)
  const grades = ['Quiz', 'Assignment', 'Exam'].map((kind, i) => ({
    task: { kind, due: new Date(now).toISOString() },
    pct: [0, 69.99, 70.001][i],
  }))
  for (w.view of ['instructor', 'student']) {
    for (const weeks of [4, 6, 8, 12]) {
      function Probe() {
        const [ready, setReady] = useState(false)
        const chart = Chart({ grades })
        if (!ready) {
          change(elements(chart, 'select')[0], weeks)
          if (w.view === 'student')
            elements(chart, 'button')
              .find((b) => b.props.children.includes('Assignments'))
              .props.onClick()
          setReady(true)
          return null
        }
        const [plot] = elements(chart, AreaChart)
        const [tooltip] = elements(plot, Tooltip)
        const keys = elements(plot, Area).map((a) => a.props.dataKey)
        assert.deepEqual(
          keys,
          w.view === 'student'
            ? ['Quizzes', 'Exams', 'Projects', 'Labs', 'Other']
            : ['Quizzes', 'Assignments'],
        )
        const [list] = elements(chart, 'details')
        assert.equal(elements(list, 'summary')[0].props.children, 'Weekly grade values')
        assert.equal(elements(list, 'div').find((n) => n.props.role === 'region').props.tabIndex, 0)
        const rows = elements(list, 'dl')[0].props.children
        assert.equal(rows.length, weeks)
        for (const [i, row] of rows.entries()) {
          const point = plot.props.data[i]
          assert.equal(elements(row, 'dt')[0].props.children.join(''), 'Week ending ' + point.name)
          assert.deepEqual(
            elements(row, 'dd').map((n) => n.props.children[0]),
            keys,
          )
          assert.deepEqual(
            elements(row, 'strong').map((n) => n.props.children),
            keys.map((k) => (point[k] === null ? 'No grades' : tooltip.props.formatter(point[k]))),
          )
        }
        // Supply the size normally measured by ResponsiveContainer.
        return [
          cloneElement(plot, { key: 'plot', width: 270, height: 185 }),
          cloneElement(list, { key: 'values' }),
        ]
      }
      const html = render(w, Probe)
      assert.match(html, /<svg[^>]*tabindex="0"/)
      assert.match(html, /<svg[^>]*aria-label="[^"]*arrow keys/)
      assert.match(html, /<strong>0%<\/strong>/)
      assert.match(html, /<strong>No grades<\/strong>/)
      assert.ok(html.includes(w.view === 'student' ? '&gt;70%' : '69.99%'))
    }
    assert.doesNotMatch(render(w, Chart, { grades: [] }), /Weekly grade values/)
  }
})

test('Planner suggestions keep whole graphemes through task changes, course changes and saving', async (t) => {
  const w = fixture(t)
  w.view = 'student'
  w.student = w.data.students[0]
  for (const grapheme of ['𠮷', 'e\u0301', '👩🏽‍🔬', '🇺🇸']) {
    const [task, other] = w.data.tasks
    task.title = 'a'.repeat(89) + grapheme + ' lab'
    other.title = 'b'.repeat(90 - grapheme.length) + grapheme + ' report'
    const expected = 'Study for ' + 'a'.repeat(89)
    let submit
    const after = structuredClone(w.data)
    w.save = (fn) => {
      fn(after)
      return true
    }
    function Probe() {
      const [step, next] = useState(0)
      const form = EditItem({ student: w.student, editor: { type: 'plan', task }, close() {} })
      const title = elements(form, 'input').find((i) => i.props['data-initial-focus'])
      const [course, linked] = elements(form, 'select')
      assert.equal(title.props.maxLength, 100)
      const complete = 'Study for ' + other.title.split(' ')[0]
      const [before, control, value] = [
        [expected, linked, other.id],
        [complete, course, 'b'],
        ['', course, 'a'],
        ['', linked, task.id],
        [expected, title, 'My own title'],
        ['My own title', linked, other.id],
        ['My own title', title, ''],
        ['', linked, task.id],
        [expected],
      ][step]
      assert.equal(title.props.value, before)
      if (control) change(control, value)
      else {
        submit = elements(form, 'form')[0].props.onSubmit
        return null
      }
      next(step + 1)
      return null
    }
    render(w, Probe)
    await submit({ preventDefault() {} })
    assert.equal(after.plans[0].title, expected)
    assert.equal(after.plans[0].taskId, task.id)
  }
})

test('Students to watch uses whole initials and preserves the full name', (t) => {
  const w = fixture(t)
  for (const [name, initials] of [
    ['Renée 𠮷田', 'R𠮷'],
    ['e\u0301va 👩🏽‍🔬', 'É👩🏽‍🔬'],
  ]) {
    w.data.students[0].name = name
    const html = render(w, Overview)
    assert.ok(html.includes('>' + initials + '</span>' + name))
    assert.ok(html.isWellFormed())
  }
})

test('Instructor View all controls have separate names and open the correct destinations', (t) => {
  const w = fixture(t)
  const calls = []
  let opened = false
  w.navigate = (path) => calls.push(path)
  function Probe() {
    const page = Overview()
    const upcoming = Upcoming(elements(page, Upcoming)[0].props)
    const action = (tree, name) =>
      elements(tree, 'button').find((b) => b.props['aria-label'] === name)
    const risk = action(page, 'View all student risk signals')
    const tasks = action(upcoming, 'View all upcoming tasks')
    assert.equal(risk.props.children, 'View all')
    assert.equal(tasks.props.children, 'View all')
    if (!calls.length) {
      risk.props.onClick()
      tasks.props.onClick()
    } else opened = elements(page, UpcomingList).length === 1
    return null
  }
  render(w, Probe)
  assert.deepEqual(calls, ['/risk'])
  assert.equal(opened, true)
})

test('the closed filter describes Any and All only where enrollment matching applies', (t) => {
  const w = fixture(t)
  function Probe() {
    const [button] = elements(CourseFilter({}), 'button')
    const ids = button.props['aria-describedby'].split(' ')
    const labels = ids.map((id) => button.props.children.find((child) => child?.props?.id === id))
    const expected =
      w.view === 'instructor' && w.scope.ids.length === 2
        ? ['2 courses selected', w.scope.match === 'all' ? 'All' : 'Any']
        : [w.scope.ids.length === 2 ? '2 courses selected' : 'CS 301 · Algorithms']
    assert.equal(ids.length, expected.length)
    assert.deepEqual(
      labels.map((n) => n.props.children),
      expected,
    )
    return null
  }
  for (w.view of ['instructor', 'student']) {
    w.student = w.view === 'student' ? w.data.students[0] : undefined
    for (const ids of [['a'], ['a', 'b']])
      for (const match of ['any', 'all']) {
        w.scope = { ids, match }
        render(w, Probe)
      }
  }
})

test('Account, Add new and mobile navigation dismiss on focus leave and return focus on Escape or search', (t) => {
  const w = fixture(t)
  const listeners = new Map()
  globalThis.document = {
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
    removeEventListener(type, fn) {
      assert.equal(listeners.get(type), fn)
      listeners.delete(type)
    },
    querySelector() {
      return null
    },
  }
  t.after(() => {
    delete globalThis.document
  })
  // Drive each real trigger in turn, including the Account → Add new keyboard path.
  for (const [rotation, exit] of ['Escape', 'ctrlKey', 'metaKey', 'pointerdown'].entries()) {
    function Probe() {
      const [step, next] = useState(0)
      effects.length = 0
      const shell = Shell({ route: '/', visit: 0 })
      const quick = AddMenu()
      const buttons = elements(shell, 'button')
      const triggers = [
        buttons.find((b) => b.props['aria-label'] === 'Account menu, Instructor'),
        elements(quick, 'button')[0],
        buttons.find((b) => b.props['aria-label'] === 'Navigation'),
      ]
      // Rotate the last trigger to cover Search from both Account and Add new.
      triggers.push(...triggers.splice(0, rotation % triggers.length))
      const active = [null, 0, 0, 1, 1, 2, 2, null][step]
      assert.deepEqual(
        triggers.map((b) => b.props['aria-expanded']),
        triggers.map((_, i) => i === active),
      )
      if (step === 7) return null
      if (step > 0) {
        let returned = false
        const inside = {}
        triggers[active].props.ref.current = {
          parentElement: { contains: (node) => node === inside },
          focus() {
            returned = true
          },
        }
        const cleanup = effects.map((run) => run()).filter(Boolean)
        assert.equal(cleanup.length, 1)
        if (step % 2 === 1) {
          listeners.get('focusin')({ target: inside })
          listeners.get('pointerdown')({ target: inside })
          assert.equal(returned, false)
        } else if (active < 2) {
          listeners.get('focusin')({ target: triggers[active + 1] })
          assert.equal(returned, false)
        } else if (exit === 'pointerdown') {
          listeners.get('pointerdown')({ target: {} })
          assert.equal(returned, false)
        } else {
          listeners.get('keydown')(exit === 'Escape' ? { key: exit } : { key: 'k', [exit]: true })
          assert.equal(returned, true)
        }
        cleanup[0]()
        assert.equal(listeners.size, 0)
      }
      if (step % 2 === 0 && step < 6) triggers[step / 2].props.onClick()
      next(step + 1)
      return null
    }
    render(w, Probe)
  }
})
