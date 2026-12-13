import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  workspaceRoute,
  newWorkspaceEntry,
  optInEntries,
  optInReturnScope,
  searchTask,
  searchResults,
} from './workspace-navigation.ts'
import { readSignalList } from './signal-list.ts'
import { normalizeScope, unrestricted } from './course-scope.ts'
import { emptyFilters, readMailList } from './mail-list.ts'

test('the overall opt-in roster and the email review restore independent course selections', () => {
  for (const scope of [
    unrestricted,
    { ids: ['bio'], match: 'any' },
    { ids: ['bio', 'math'], match: 'any' },
    { ids: ['bio', 'math'], match: 'all' },
  ]) {
    const trip = optInEntries(scope)
    const filters = { ...emptyFilters, query: 'Olivia', statuses: ['Preview'] }
    const order = 'Earliest deadline'
    const previous = structuredClone({
      optInVisit: trip.emails,
      mailList: { filters, order, checked: ['student'], review: true },
    })
    assert.deepEqual(optInReturnScope(trip.students.id, previous.optInVisit), scope)
    assert.deepEqual(readMailList(previous.mailList), { filters, order })
    assert.deepEqual(optInReturnScope(trip.emails.id, trip.students), unrestricted)
    const rosterScope = { ids: ['cs'], match: 'any' }
    trip.students.scope = rosterScope
    assert.deepEqual(optInReturnScope(trip.emails.id, trip.students), rosterScope)
    assert.deepEqual(optInReturnScope(trip.students.id, previous.optInVisit), scope)
  }
})

test('ordinary navigation, other visits and malformed history never overwrite shared filters', () => {
  const { emails, students } = optInEntries({ ids: ['bio', 'math'], match: 'all' })
  assert.equal(optInReturnScope(undefined, emails), undefined)
  assert.equal(optInReturnScope(optInEntries(unrestricted).students.id, emails), undefined)
  assert.equal(optInReturnScope(students.id, undefined), undefined)
  for (const scope of [
    null,
    {},
    { ids: 'bio' },
    { ids: [null], match: 'any' },
    { ids: [], match: 'bad' },
  ])
    assert.equal(optInReturnScope(students.id, { ...emails, scope }), undefined)
  // The workspace rechecks membership against active courses on every visit.
  assert.deepEqual(normalizeScope(optInReturnScope(students.id, emails), ['math']), {
    ids: ['math'],
    match: 'any',
  })
})

const student = [
  ['/'],
  ['/planner'],
  ['/courses'],
  ['/risk'],
  ['/workload'],
  ['/cohorts'],
  ['/alerts'],
]
const instructor = [['/'], ['/students'], ['/gradebook'], ['/courses'], ['/risk'], ['/emails']]

test('a history entry unavailable in the new role resolves to Overview with a matching address', () => {
  for (const [role, links, path] of [
    ['student', student, '/gradebook?student=s1&task=t2'],
    ['student', student, '/students'],
    ['student', student, '/emails'],
    ['instructor', instructor, '/planner?new=1'],
    ['instructor', instructor, '/schedule'],
    ['instructor', instructor, '/alerts'],
  ]) {
    const result = workspaceRoute(path, role, links)
    assert.deepEqual(result, { page: '/', address: '/' })
    assert.deepEqual(workspaceRoute(result.address, role, links), result)
  }
})

test('obsolete advisor links never open a student or instructor detail page', () => {
  for (const [role, links] of [
    ['student', student],
    ['instructor', instructor],
  ]) {
    for (const url of [
      '/advisor',
      '/advisor/students',
      '/advisor/risk?task=t',
      '/advisor/schedule',
      '/advisor/courses/bio',
    ]) {
      assert.deepEqual(workspaceRoute(url, role, links), { page: '/', address: '/' })
    }
  }
})

test('role changes retain permitted course, risk and schedule destinations', () => {
  for (const [role, links, path, page, address] of [
    ['student', student, '/schedule?task=t', '/planner', '/planner?task=t'],
    ['student', student, '/risk?task=t', '/risk', '/risk?task=t'],
    ['student', student, '/alerts', '/alerts', '/alerts'],
    ['instructor', instructor, '/risk-signals?level=High', '/risk', '/risk-signals?level=High'],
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
  const previous = { viewer: 'instructor', query: 'unmatched-check', status: ['Graded'] }
  const entry = newWorkspaceEntry(current, current) ? {} : previous
  const fresh = readSignalList(params, entry, 'instructor')
  assert.equal(fresh.query, '')
  assert.deepEqual(fresh.status, ['Open'])
  assert.equal(readSignalList(params, previous, 'instructor').query, 'unmatched-check')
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
