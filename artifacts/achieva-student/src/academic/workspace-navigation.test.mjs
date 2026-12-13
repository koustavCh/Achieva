import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  workspaceRoute,
  newWorkspaceEntry,
  searchTask,
  searchResults,
} from './workspace-navigation.ts'
import { readSignalList } from './signal-list.ts'

const student = [['/'], ['/planner'], ['/courses'], ['/risk']]
const advisor = [['/'], ['/students'], ['/courses'], ['/risk'], ['/schedule']]
const instructor = [['/'], ['/students'], ['/gradebook'], ['/courses'], ['/risk'], ['/emails']]

test('a history entry unavailable in the new role resolves to Overview with a matching address', () => {
  for (const [role, links, path] of [
    ['student', student, '/gradebook?student=s1&task=t2'],
    ['student', student, '/advisor/students'],
    ['advisor', advisor, '/gradebook?focusCourse=bio'],
    ['advisor', advisor, '/planner?new=1'],
    ['instructor', instructor, '/alerts'],
  ]) {
    const result = workspaceRoute(path, role, links)
    assert.deepEqual(result, { page: '/', address: '/' })
    assert.deepEqual(workspaceRoute(result.address, role, links), result)
  }
})

test('role changes retain permitted course, risk and schedule destinations', () => {
  for (const [role, links, path, page, address] of [
    ['student', student, '/schedule?task=t', '/planner', '/planner?task=t'],
    ['student', student, '/advisor/risk?task=t', '/risk', '/risk?task=t'],
    ['advisor', advisor, '/advisor/schedule', '/schedule', '/advisor/schedule'],
    ['advisor', advisor, '/risk-signals?level=High', '/risk', '/risk-signals?level=High'],
    ['instructor', instructor, '/courses/bio', '/courses', '/courses/bio'],
    [
      'instructor',
      instructor,
      '/gradebook?focusCourse=bio',
      '/gradebook',
      '/gradebook?focusCourse=bio',
    ],
  ]) {
    assert.deepEqual(workspaceRoute(path, role, links), { page, address })
  }
})

test('an explicit same-student search has fresh risk filters while Back retains the original query', () => {
  const current = '/risk?student=st-10'
  const params = new URLSearchParams('student=st-10')
  const previous = { viewer: 'advisor', query: 'unmatched-check', status: ['Graded'] }
  const entry = newWorkspaceEntry(current, current) ? {} : previous
  const fresh = readSignalList(params, entry, 'advisor')
  assert.equal(fresh.query, '')
  assert.deepEqual(fresh.status, ['Open'])
  assert.equal(readSignalList(params, previous, 'advisor').query, 'unmatched-check')
  assert.equal(newWorkspaceEntry('/risk?task=bio', '/risk?task=bio'), true)
  assert.equal(newWorkspaceEntry('/risk', '/risk'), false)
})

const task = (id, day) => ({
  id,
  courseId: 'bio',
  title: 'Reading quiz',
  kind: 'Quiz',
  due: new Date(2026, 11, day, 12).toISOString(),
  maxPoints: 20,
})
const entries = (tasks) => tasks.map((t) => ({ ...searchTask(t, tasks, 'BIO 115'), id: t.id }))

test('workspace search exposes all pages and a matching reference reaches one duplicate', () => {
  const list = entries(
    Array.from({ length: 41 }, (_, i) => task('bio-' + String(i).padStart(6, '0'), 12)),
  )
  for (const limit of [20, 40, 60]) {
    const { total, shown } = searchResults(list, 'Reading quiz BIO 115', limit)
    assert.equal(total, 41)
    assert.deepEqual(shown, list.slice(0, limit))
  }
  for (const row of list) {
    const ref = row.description.split(' · ').at(-1)
    assert.match(ref, /^Ref /)
    assert.deepEqual(searchResults(list, ref, 20), { total: 1, shown: [row] })
  }
})

test('a displayed due date, local calendar date, title with course and email can narrow results', () => {
  const list = entries([task('a', 1), task('b', 12), task('c', 17)])
  for (const query of [
    'Dec 12',
    '2026-12-12',
    'Dec 12, 2026',
    'Reading quiz · BIO 115 Dec 12',
    list[1].description,
  ])
    assert.deepEqual(searchResults(list, query, 20).shown, [list[1]])
  assert.deepEqual(searchResults(list, 'Dec 1', 20).shown, [list[0]])
  assert.equal(searchResults(list, 'Dec 2', 20).total, 0)
  const learner = { label: 'Alex', email: 'demo@example.edu' }
  assert.deepEqual(searchResults([...list, learner], 'DEMO@example.edu', 20).shown, [learner])
})
