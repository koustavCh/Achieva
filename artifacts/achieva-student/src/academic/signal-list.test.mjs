import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readSignalList, signalFocus, riskURL, signalMatch } from './signal-list.ts'
test('only a valid course in scope is eligible for a deep link', () => {
  const all = { ids: [], match: 'any' },
    bio = { ids: ['bio'], match: 'any' }
  assert.ok(signalFocus('cs', ['cs', 'bio'], bio).outside)
  assert.ok(signalFocus('missing', ['cs'], all).outside)
  assert.equal(signalFocus('cs', ['cs'], all).outside, false)
  assert.equal(signalFocus(null, ['cs'], bio).outside, false)
})
test('Back and refresh recall only the active viewer and fresh task links include history', () => {
  const saved = {
    viewer: 'instructor',
    query: 'a@b.example',
    sort: 'Due date',
    status: ['Graded'],
    openFirst: false,
    limit: 36,
    scroll: 491,
    kind: ['Quiz'],
  }
  const url = riskURL(
    'https://demo.example/risk?level=High&task=q&focusCourse=cs',
    ['Moderate'],
    true,
  )
  const result = readSignalList(url.searchParams, saved, 'instructor')
  for (const k of ['query', 'sort', 'status', 'kind', 'openFirst', 'limit', 'scroll'])
    assert.deepEqual(result[k], saved[k])
  assert.deepEqual(result.level, ['Moderate'])
  assert.deepEqual(Object.fromEntries(url.searchParams), { level: 'Moderate', task: 'q' })
  const switched = readSignalList(url.searchParams, saved, 'student-x')
  assert.equal(switched.query, '')
  assert.deepEqual(switched.status, [])
  assert.equal(switched.limit, 12)
  assert.equal(riskURL(url.href, [], false).search, '?task=q')
})
test('multiple levels round trip with search and student details out of the location', () => {
  const href = riskURL('https://demo.example/risk?level=Low', ['High', 'Moderate'], false)
  const saved = {
    viewer: 'instructor',
    students: ['a', 'b'],
    kind: ['Quiz', 'Lab'],
    status: ['Open', 'Completed'],
    query: 'private',
  }
  const result = readSignalList(href.searchParams, saved, 'instructor')
  assert.equal(href.search, '?level=High&level=Moderate')
  assert.deepEqual(result.level, ['High', 'Moderate'])
  assert.deepEqual(result.students, ['a', 'b'])
  assert.deepEqual(result.kind, ['Quiz', 'Lab'])
  assert.deepEqual(result.status, ['Open', 'Completed'])
  assert.deepEqual(readSignalList(href.searchParams, saved, 'student-A').students, [])
  assert.deepEqual(
    readSignalList(new URLSearchParams('student=s'), saved, 'instructor').students,
    [],
  )
})
test('multi selections allow either value within a group and require all groups', () => {
  const f = (student, kind, status) =>
    signalMatch(student, kind, status, new Set(['a', 'b']), ['Quiz', 'Lab'], ['Open', 'Completed'])
  assert.ok(f('b', 'Quiz', 'Completed'))
  assert.ok(f('a', 'Lab', 'Open'))
  assert.ok(!f('c', 'Quiz', 'Open'))
  assert.ok(!f('a', 'Lab', 'Graded'))
  assert.ok(!f('a', 'Exam', 'Open'))
  assert.ok(!signalMatch('a', 'Quiz', 'Open', new Set(['gone']), [], []))
  assert.ok(signalMatch('a', 'Quiz', 'Open', new Set(), [], []))
})
