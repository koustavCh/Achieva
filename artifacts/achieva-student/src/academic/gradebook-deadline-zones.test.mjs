import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponents } from './test-components.mjs'
import { localDeadline, taskDeadline } from './task-details.ts'
import { calculateRisks } from './risk.ts'
import { isAssigned } from './types.ts'
import { searchTask } from './workspace-navigation.ts'

const loader = loadComponents({
  'Instructor.tsx': 'TaskEditor',
  'Planner.tsx': 'AlertPage',
})
const { Context } = await import('./workspace.tsx')
const { TaskEditor, Gradebook } = await import('./Instructor.tsx')
const { Signals } = await import('./Signals.tsx')
const { AlertPage } = await import('./Planner.tsx')
loader.deregister()

const ny = 'America/New_York'
const la = 'America/Los_Angeles'
const earlier = '2027-11-07T05:30:09.123Z'
const later = '2027-11-07T06:30:09.123Z'
const now = Date.parse('2027-08-08T22:00:00Z')

function fixture(t, due = later) {
  const prior = process.env.TZ
  process.env.TZ = ny
  t.mock.timers.enable({ apis: ['Date'], now })
  globalThis.window = { location: { search: '' } }
  globalThis.history = { state: {} }
  t.after(() => {
    if (prior === undefined) delete process.env.TZ
    else process.env.TZ = prior
    delete globalThis.history
    delete globalThis.window
  })
  const student = { id: 's', name: 'Alex Test', email: 'alex@example.org', courseIds: ['c'] }
  const task = { id: 'exam', courseId: 'c', title: 'Exam', kind: 'Exam', maxPoints: 100, due }
  const data = {
    students: [student],
    courses: [{ id: 'c', code: 'CS 301', name: 'Algorithms', section: '01' }],
    tasks: [task],
    grades: [],
    completed: {},
    plans: [],
    reminders: [],
    preferences: {},
    dismissed: ['due:s:exam'],
  }
  const saves = []
  return {
    data,
    catalog: data,
    student,
    saves,
    scope: { ids: [], match: 'any' },
    profile: { role: 'instructor', studentId: '' },
    view: 'instructor',
    risks: calculateRisks(data, now),
    save(update) {
      const next = structuredClone(data)
      update(next)
      saves.push(next)
      return true
    },
  }
}

// Use one React render with successive state updates. This preserves both the
// editor's draft and memoized results when the zone changes without a new snapshot.
function exercise(workspace, screen, ...steps) {
  function Probe() {
    const [index, advance] = useState(0)
    steps[index](screen())
    if (index + 1 < steps.length) advance(index + 1)
    return null
  }
  renderToStaticMarkup(createElement(Context.Provider, { value: workspace }, createElement(Probe)))
}
function find(node, predicate) {
  if (!node?.props) return
  if (predicate(node)) return node.props
  for (const child of [node.props.children].flat(Infinity)) {
    const found = find(child, predicate)
    if (found) return found
  }
}
function editor(w) {
  return () => TaskEditor({ original: w.data.tasks[0], students: w.data.students, close() {} })
}
const dueInput = (form) => find(form, (n) => n.props.type === 'datetime-local')
const occurrence = (form) => find(form, (n) => n.type === 'select' && n.props.value?.endsWith('Z'))
const change = (control, value) => control.onChange({ target: { value } })
const submit = (form) => find(form, (n) => n.type === 'form').onSubmit({ preventDefault() {} })

test('travel during a title edit preserves the deadline, read receipt and enrollment', (t) => {
  const due = '2027-11-08T10:00:09.123-05:00'
  const w = fixture(t, due)
  w.student.enrolledAt = { c: '2027-11-08T15:00:00Z' }
  exercise(
    w,
    editor(w),
    (form) => {
      assert.equal(dueInput(form).value, '2027-11-08T10:00')
      process.env.TZ = la
      change(
        find(form, (n) => n.type === 'input' && n.props.value === 'Exam'),
        'Final',
      )
    },
    (form) => {
      assert.equal(dueInput(form).value, '2027-11-08T07:00')
      submit(form)
    },
  )
  assert.deepEqual(w.saves, [{ ...w.data, tasks: [{ ...w.data.tasks[0], title: 'Final' }] }])
})

test('zone changes after editing or between rendering and typing require local review', (t) => {
  const w = fixture(t)
  exercise(
    w,
    editor(w),
    (form) => {
      process.env.TZ = la
      change(dueInput(form), '2027-11-07T12:00')
    },
    (form) => {
      assert.equal(dueInput(form).value, '2027-11-06T23:30')
      change(dueInput(form), '2027-11-07T12:00')
    },
    (form) => {
      process.env.TZ = ny
      submit(form)
    },
    (form) => {
      assert.equal(w.saves.length, 0)
      assert.equal(dueInput(form).value, '2027-11-07T15:00')
      submit(form)
    },
  )
  assert.equal(w.saves[0].tasks[0].due, '2027-11-07T20:00:00.000Z')
})

test('a five-minute edit retains the second occurrence and a late-enrolled student’s plan', (t) => {
  const w = fixture(t)
  w.student.enrolledAt = { c: '2027-11-07T06:10:00Z' }
  w.data.plans.push({ id: 'review', studentId: 's', courseId: 'c', taskId: 'exam' })
  exercise(
    w,
    editor(w),
    (form) => {
      assert.equal(occurrence(form).value, later)
      change(dueInput(form), '2027-11-07T01:35')
    },
    submit,
  )
  const [next] = w.saves
  assert.equal(next.tasks[0].due, '2027-11-07T06:35:00.000Z')
  assert.ok(isAssigned(w.student, next.tasks[0]))
  assert.deepEqual(next.plans, w.data.plans)
  exercise(
    w,
    editor(w),
    (form) => change(occurrence(form), earlier),
    submit,
    (form) => {
      assert.match(
        find(form, (n) => n.props.role === 'alert').children,
        /on or after their enrollment/,
      )
    },
  )
  assert.equal(w.saves.length, 1, 'the earlier occurrence would strand a linked plan')
})

test('an explicit repeated-hour choice follows edited minutes and survives a skipped hour', (t) => {
  const w = fixture(t, earlier)
  exercise(
    w,
    editor(w),
    (form) => {
      assert.deepEqual(
        occurrence(form).children.map((o) => o.props.value),
        [earlier, later],
      )
      change(occurrence(form), later)
    },
    (form) => {
      assert.equal(occurrence(form).value, later)
      change(dueInput(form), '2028-03-12T02:30')
    },
    (form) => {
      assert.equal(dueInput(form)['aria-invalid'], true)
      submit(form)
      assert.equal(w.saves.length, 0)
      change(dueInput(form), '2027-11-07T01:38')
    },
    submit,
  )
  assert.equal(w.saves[0].tasks[0].due, '2027-11-07T06:38:00.000Z')
})

test('changed dates restore saved seconds and half-hour clock changes retain the chosen side', (t) => {
  fixture(t)
  assert.equal(localDeadline('2027-11-07T01:30', later, '2027-11-08T06:30:00Z'), later)
  process.env.TZ = 'Australia/Lord_Howe'
  assert.equal(
    localDeadline('2027-04-04T01:46', '2027-04-03T15:15:00Z'),
    '2027-04-03T15:16:00.000Z',
  )
})

test('Gradebook, Risk, Alerts, course labels and search follow the current zone on rerender', (t) => {
  const w = fixture(t, '2027-08-09T01:45:00.000Z')
  const task = w.data.tasks[0]
  const zones = [ny, 'Europe/London', 'Asia/Kolkata', ny]
  const expected = [
    'Aug 8, 2027, 9:45 PM',
    'Aug 9, 2027, 2:45 AM',
    'Aug 9, 2027, 7:15 AM',
    'Aug 8, 2027, 9:45 PM',
  ]
  history.state.gradebook = { status: ['Due today'] }
  function check(screen, read) {
    exercise(
      w,
      screen,
      ...zones.map((zone, i) => (tree) => {
        assert.equal(process.env.TZ, zone)
        assert.ok(read(tree).includes(expected[i]), zone)
        assert.equal(taskDeadline(task), expected[i])
        assert.ok(searchTask(task, w.data.tasks, 'CS 301').description.includes(expected[i]))
        process.env.TZ = zones[i + 1] ?? ny
      }),
    )
  }
  check(Gradebook, (tree) => {
    const hasRow = !!find(tree, (n) => n.type === 'td')
    assert.equal(hasRow, process.env.TZ !== 'Europe/London')
    return find(tree, (n) => n.props.kind === 'task' && n.props.options).options[0].detail
  })
  const riskDue = (tree) => find(tree, (n) => n.props.className === 'sgDue').children[0]
  check(Signals, riskDue)
  w.view = w.profile.role = 'student'
  w.profile.studentId = w.student.id
  check(Signals, riskDue)
  check(
    () => AlertPage({ student: w.student }),
    (tree) => find(tree, (n) => n.type === 'small' && n.props.children?.[0] === 'Due ').children[1],
  )
})
