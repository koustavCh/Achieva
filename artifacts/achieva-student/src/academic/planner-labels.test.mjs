import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { taskDescription } from './task-details.ts'

// Render the actual components without a browser or a development server.
const loader = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.endsWith('.tsx') && name.startsWith('.') && !/\.(ts|tsx|css)$/.test(name)) {
      name += existsSync(new URL(name + '.tsx', context.parentURL)) ? '.tsx' : '.ts'
    }
    return next(name, context)
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' }
    if (!url.endsWith('.tsx')) return next(url, context)
    const tsx = readFileSync(new URL(url), 'utf8')
    const { outputText } = ts.transpileModule(tsx, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})
const { Context } = await import('./workspace.tsx')
const { Planner, Alerts } = await import('./Planner.tsx')
loader.deregister()

const student = { id: 'student', courseIds: ['bio'] }
const course = { id: 'bio', code: 'BIO 115', name: 'Biology' }
const due = '2026-12-14T14:00:00Z'
const tasks = ['a123456', 'b123456', 'c123456'].map((id, index) => ({
  id,
  title: 'Reading quiz',
  kind: 'Quiz',
  courseId: course.id,
  due,
  maxPoints: index === 2 ? 22 : 20,
}))
const plans = tasks.map((task) => ({
  studentId: student.id,
  id: 'study-' + task.id,
  taskId: task.id,
  courseId: course.id,
  title: 'Study for Reading quiz',
  start: due,
  minutes: 45,
  done: false,
}))

function render(page, completed = []) {
  const data = {
    students: [student],
    courses: [course],
    tasks,
    plans,
    reminders: plans.map((plan) => ({ ...plan, id: 'plan-' + plan.id, at: due, read: false })),
    grades: [],
    completed: { [student.id]: completed },
    dismissed: [],
  }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  return renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(page)))
}

test('planner and alert actions disambiguate assessments even after an identical task is completed', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(due) })
  globalThis.window = { location: { search: '' } }
  t.after(() => {
    delete globalThis.window
  })
  const planner = render(Planner)
  const inbox = render(Alerts)
  for (const task of tasks) {
    const detail = taskDescription(task, tasks)
    const key = task.title + ' · BIO 115 · ' + detail
    for (const action of [
      'Mark complete ',
      'Plan time for ',
      'Complete ',
      'Edit Study for ',
      'Delete Study for ',
    ]) {
      assert.ok(planner.includes('aria-label="' + action + key + '"'), action + key)
    }
    assert.ok(planner.includes('45 min · ' + task.title + ' · ' + detail + '</small>'))
    assert.ok(planner.includes('BIO 115 · Quiz · ' + detail + '</small>'))
    assert.ok(planner.includes('<small class="">' + detail + '</small>'))
    assert.ok(inbox.includes('aria-label="Make a plan for ' + key + '"'))
    assert.ok(inbox.includes('aria-label="Edit Study for ' + key + '"'))
  }
  const remaining = render(Planner, [tasks[0].id])
  assert.doesNotMatch(remaining, /aria-label="Mark complete Reading quiz[^"]*Ref a123456"/)
  assert.match(remaining, /aria-label="Mark complete Reading quiz[^"]*Ref b123456"/)
})

test('recurring meetings use the saved course location on consecutive weeks', (t) => {
  const monday = new Date(2026, 11, 14, 8).getTime()
  t.mock.timers.enable({ apis: ['Date'], now: monday })
  globalThis.window = { location: { search: '' } }
  t.after(() => {
    delete globalThis.window
  })
  const course = { id: 'cs-301', code: 'CS 301', room: 'QA Hall 512' }
  const student = { id: 'learner', courseIds: [course.id] }
  const data = {
    students: [student],
    courses: [course],
    tasks: [],
    plans: [],
    reminders: [],
    grades: [],
    completed: {},
    dismissed: [],
  }
  const value = { data, student, view: 'student', risks: [], scope: { ids: [], match: 'any' } }
  const page = () =>
    renderToStaticMarkup(createElement(Context.Provider, { value }, createElement(Planner)))
  for (let week = 0; week < 2; week++) {
    const html = page()
    assert.match(html, /QA Hall 512/)
    assert.doesNotMatch(html, /Science Hall 204|Life Sciences 110/)
    t.mock.timers.tick(7 * 86400000)
  }
  course.room = 'Online'
  assert.match(page(), /Online/)
  course.room = ''
  assert.match(page(), /Science Hall 204/)
})
