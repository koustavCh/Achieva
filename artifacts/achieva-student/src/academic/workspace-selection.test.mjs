import test from 'node:test'
import assert from 'node:assert/strict'
import { readWorkspaceChoices, resumeProfile, saveWorkspaceChoices } from './workspace-selection.ts'
import { optInEntries } from './workspace-navigation.ts'
import { profileKey, storedProfile } from './profile-client.ts'
import { gradeScope } from './grade-filters.ts'
import { readGradeLink } from './gradebook-link.ts'
import { unrestricted } from './course-scope.ts'

const profile = { role: 'instructor', studentId: '', expiresAt: Date.now() + 3600000 }
const student = { ...profile, role: 'student', studentId: 'st-01' }
const current = '8e946d2f-e08d-405a-b3ce-a222053da2f0'
const courseIds = ['cs-301', 'bio-115', 'econ-202', 'math-240']
const data = {
  courses: courseIds.map((id) => ({ id })),
  students: [
    { id: 'st-01', name: 'Sample One', courseIds },
    { id: current, name: 'Sample Two', courseIds: ['cs-301'] },
  ],
}
const one = { ids: ['cs-301'], match: 'any' }
const both = { ids: ['cs-301', 'bio-115'], match: 'all' }
const selecting = (scope) => ({ preview: false, activeId: '', filters: { instructor: scope } })
const preview = { preview: true, activeId: current, filters: { ['student-' + current]: one } }
const restore = () => readWorkspaceChoices({ profile, data })

// Quota can reject growth while still allowing reads and shorter writes.
function tab(t) {
  const storage = new Map([[profileKey, 'mock-grant']])
  const history = {
    state: { visit: 'keep' },
    replaceState(next) {
      this.state = structuredClone(next)
    },
  }
  const session = {
    full: false,
    getItem: (k) => storage.get(k) ?? null,
    setItem(k, v) {
      if (this.full && v.length > (storage.get(k)?.length ?? 0))
        throw new DOMException('Full', 'QuotaExceededError')
      storage.set(k, v)
    },
    removeItem: (k) => storage.delete(k),
  }
  for (const [key, value] of Object.entries({ history, sessionStorage: session })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  return session
}

test('a longer preview ID survives quota failure and stays unavailable after deletion', (t) => {
  const session = tab(t)
  saveWorkspaceChoices(profile, { preview: true, activeId: 'st-01', filters: {} }, true)
  session.full = true
  assert.equal(saveWorkspaceChoices(profile, preview, true), true)
  assert.equal(session.getItem('ach-student'), 'st-01')
  assert.deepEqual(restore(), preview)
  const remaining = { ...data, students: [data.students[0]] }
  const choices = readWorkspaceChoices({ profile, data: remaining })
  assert.deepEqual(choices, { preview: true, activeId: current, filters: {} })
  assert.equal(
    remaining.students.find((s) => s.id === choices.activeId),
    undefined,
  )
  assert.doesNotMatch(JSON.stringify(history.state), /mock-grant|Sample/)
  assert.equal(storedProfile(), 'mock-grant')
})

test('Gradebook reload retains the student and 16 scoped records instead of all 64', (t) => {
  const session = tab(t)
  const records = {
    ...data,
    tasks: courseIds.flatMap((courseId) =>
      Array.from({ length: 16 }, (_, i) => ({ id: courseId + i, courseId, due: '2026-11-01' })),
    ),
  }
  const link = readGradeLink(new URLSearchParams('student=st-01'))
  const list = () => gradeScope(records, restore().filters.instructor, link)
  saveWorkspaceChoices(profile, selecting(unrestricted), true)
  assert.equal(list().activeTasks.length, 64)
  session.full = true
  saveWorkspaceChoices(profile, selecting(one), true)
  assert.deepEqual(restore(), selecting(one))
  assert.deepEqual(
    list().students.map((s) => s.id),
    ['st-01'],
  )
  assert.equal(list().activeTasks.length, 16)
  assert.ok(list().activeTasks.every((task) => task.courseId === 'cs-301'))
})

test('ordinary revisits retain the latest shared scope and recovery retires old fallback data', (t) => {
  const session = tab(t)
  session.full = true
  saveWorkspaceChoices(profile, selecting(one), true)
  const previous = structuredClone(history.state)
  history.state = {}
  saveWorkspaceChoices(profile, selecting(both), true)
  const latest = restore()
  history.state = previous
  saveWorkspaceChoices(profile, latest, true)
  assert.deepEqual(restore(), selecting(both))
  session.full = false
  saveWorkspaceChoices(profile, latest, true)
  assert.deepEqual(history.state, { visit: 'keep' })
  history.state = {}
  assert.deepEqual(restore(), selecting(both))
})

test('the opt-in roster trip keeps separate return scopes in a full tab', (t) => {
  tab(t).full = true
  const trip = optInEntries(both)
  history.state = { optInVisit: trip.emails }
  saveWorkspaceChoices(profile, selecting(both), true)
  const emails = structuredClone(history.state)
  history.state = { optInVisit: trip.students }
  saveWorkspaceChoices(profile, selecting(unrestricted), true)
  const roster = structuredClone(history.state)
  for (const [entry, scope] of [
    [emails, both],
    [roster, unrestricted],
    [emails, both],
  ]) {
    history.state = entry
    assert.deepEqual(restore(), selecting(scope))
  }
})

test('a fallback never overrides another sign-in or grants preview to a Student', (t) => {
  tab(t).full = true
  saveWorkspaceChoices(profile, preview, true)
  for (const other of [student, { ...profile, expiresAt: profile.expiresAt + 1 }]) {
    assert.deepEqual(readWorkspaceChoices({ profile: other, data }), {
      preview: false,
      activeId: '',
      filters: {},
    })
  }
  const own = { preview: false, activeId: '', filters: { 'student-st-01': one } }
  saveWorkspaceChoices(student, own, true)
  assert.deepEqual(readWorkspaceChoices({ profile: student, data }), own)
})

test('stale keys, removed courses and invalid selections do not leak into the current profile', (t) => {
  const session = tab(t)
  session.setItem('ach-view', 'student')
  session.setItem('ach-student', current)
  session.setItem(
    'ach-course-filters',
    JSON.stringify({
      instructor: both,
      'student-st-01': { ids: ['cs-301', 'removed'], match: 'all' },
      ['student-' + current]: both,
      unrelated: 'ignored',
    }),
  )
  assert.deepEqual(readWorkspaceChoices({ profile: student, data }), {
    preview: false,
    activeId: '',
    filters: { 'student-st-01': one },
  })
  assert.deepEqual(restore().filters['student-' + current], one)
  session.setItem('ach-course-filters', '{')
  assert.deepEqual(restore(), { preview: true, activeId: current, filters: {} })
})

test('a memory-only sign-in stays usable with browser storage blocked', (t) => {
  const session = tab(t)
  const denied = () => {
    throw new DOMException('Blocked', 'SecurityError')
  }
  session.setItem = session.getItem = session.removeItem = history.replaceState = denied
  assert.equal(storedProfile(), '')
  assert.deepEqual(restore(), { preview: false, activeId: '', filters: {} })
  assert.equal(saveWorkspaceChoices(profile, preview, false), true)
  assert.deepEqual(history.state, { visit: 'keep' })
})

test('when both writes fail a reload requires sign-in and the caller gets a warning', (t) => {
  const session = tab(t)
  saveWorkspaceChoices(profile, selecting(one), true)
  session.full = true
  history.replaceState = () => {
    throw new DOMException('History blocked', 'SecurityError')
  }
  assert.equal(saveWorkspaceChoices(profile, selecting(both), true), false)
  assert.equal(storedProfile(), '')
  assert.equal(session.getItem('ach-view'), 'instructor')
  assert.deepEqual(history.state, { visit: 'keep' })
})

test('without the history backup a full tab cannot reopen the previous learner', (t) => {
  const session = tab(t)
  saveWorkspaceChoices(profile, { preview: true, activeId: 'st-01', filters: {} }, true)
  assert.equal(resumeProfile(), 'mock-grant')
  session.full = true
  assert.equal(saveWorkspaceChoices(profile, preview, true), true)
  const savedEntry = history.state
  assert.equal(resumeProfile(), 'mock-grant')
  assert.deepEqual(restore(), preview)
  history.state = null
  assert.equal(resumeProfile(), '')
  assert.equal(restore().activeId, '')
  history.state = savedEntry
  assert.deepEqual(restore(), preview)
  session.full = false
  saveWorkspaceChoices(profile, preview, true)
  history.state = null
  assert.equal(resumeProfile(), 'mock-grant')
  assert.deepEqual(restore(), preview)
})

test('losing a Gradebook history entry after a failed write cannot widen the course filter', (t) => {
  const session = tab(t)
  saveWorkspaceChoices(profile, selecting(unrestricted), true)
  session.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  assert.equal(saveWorkspaceChoices(profile, selecting(one), true), true)
  assert.deepEqual(restore(), selecting(one))
  assert.equal(resumeProfile(), 'mock-grant')
  history.state = { gradebook: { student: 'st-01' } }
  assert.equal(resumeProfile(), '')
})

test('an active memory-only preview can still select a student without a saved course filter', (t) => {
  const session = tab(t)
  session.removeItem(profileKey)
  session.setItem('ach-view', 'student')
  session.setItem('ach-student', current)
  assert.equal(resumeProfile(), '')
  assert.deepEqual(restore(), { preview: true, activeId: current, filters: {} })
})
