import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSignalOrder, signalFieldKeys, signalPresets, sortSignals } from './signal-sort.ts'

const row = (id, name, risk, day, state, course, title, kind) => ({
  id,
  who: { name },
  risk: { probability: risk },
  state,
  subject: { code: course },
  task: { title, kind, id, due: '2026-12-' + day + 'T12:00:00-05:00' },
})
const rows = [
  row('a', 'Max', 0.93, 14, 'Graded', 'CS 9', 'Quiz 10', 'Quiz'),
  row('b', 'Zoe', 0.21, 16, 'Open', 'BIO 120', 'Quiz 2', 'Quiz'),
  row('c', 'Max', 0.81, 15, 'Open', 'CS 11', 'Lab', 'Lab'),
  row('d', 'Amy', 0.93, 14, 'Completed', 'BIO 120', 'Exam', 'Exam'),
  row('e', 'Amy', 0.81, 16, 'Open', 'CS 11', 'Lab 2', 'Lab'),
]
const ids = (order, first = false, input = rows) =>
  sortSignals(input, order, first)
    .map((r) => r.id)
    .join('')
const asc = (field) => ({ field, direction: 'asc' })
const desc = (field) => ({ field, direction: 'desc' })

test('both group settings give deterministic quick orders without changing input', () => {
  const copy = structuredClone(rows)
  const expected = {
    'Highest risk': ['daceb', 'cebda'],
    'Due date': ['daceb', 'cebda'],
    'Lowest risk': ['bceda', 'bceda'],
    'Latest due': ['ebcda', 'ebcda'],
  }
  for (const preset of Object.keys(signalPresets)) {
    for (const group of [false, true]) {
      assert.equal(ids(preset, group), expected[preset][+group])
      assert.equal(ids(preset, group), ids(preset, group, [...rows].reverse()))
    }
  }
  assert.deepEqual(rows, copy)
})
test('custom priorities work in either direction, resolve ties and respect Open first', () => {
  assert.equal(ids([asc('course'), desc('title')]), 'bdaec')
  assert.equal(ids([asc('course'), asc('title')]), 'dbace')
  assert.equal(ids([desc('student'), asc('kind')]), 'bcade')
  assert.equal(ids([asc('title')]), 'dceba')
  assert.equal(ids([asc('status'), desc('risk')]), 'daceb')
  assert.equal(ids([desc('status'), asc('risk')]), 'bcead')
  assert.equal(ids([asc('status'), asc('risk')], true), 'bceda')
  assert.equal(ids([asc('student'), desc('due')]), 'edcab')
  assert.equal(ids([desc('kind'), asc('risk')]), 'baced')
  assert.equal(ids([desc('course'), asc('risk')]), 'ceabd')
})
test('parsing ignores malformed history, duplicate fields and names in student view', () => {
  const full = signalFieldKeys(false).map(asc)
  assert.equal(full.length, 7)
  assert.deepEqual(parseSignalOrder(full), full)
  assert.equal(parseSignalOrder(full, true), 'Highest risk')
  assert.deepEqual(
    parseSignalOrder(signalFieldKeys(true).map(asc), true),
    full.filter((x) => x.field !== 'student'),
  )
  for (const v of [
    undefined,
    {},
    'toString',
    null,
    [],
    [null],
    [asc('grade')],
    [asc('due'), desc('due')],
    [{ field: 'title', direction: 'up' }],
  ]) {
    assert.equal(parseSignalOrder(v), 'Highest risk')
  }
  for (const preset of Object.keys(signalPresets)) assert.equal(parseSignalOrder(preset), preset)
})
test('same-name collisions and equivalent timestamps resolve by stable pair ID', () => {
  const same = rows[0]
  const two = [
    { ...same, id: '2' },
    { ...same, id: '1', task: { ...same.task, due: '2026-12-14T17:00:00Z' } },
  ]
  assert.equal(ids('Due date', false, two), '12')
  assert.equal(ids([asc('due'), desc('student')], false, two.reverse()), '12')
})
