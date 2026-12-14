import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesDeadline, urgencyRank } from './signal-deadline.ts'
import { readSignalList } from './signal-list.ts'
import { parseSignalOrder, sortSignals } from './signal-sort.ts'
import { nextWorkspaceTick } from './workspace-clock.ts'

const now = Date.parse('2027-01-02T17:00:00Z')
const hour = 3_600_000
test('rolling windows include their exact upper bounds, exclude closed tasks and respect the clock', () => {
  const match = (offset, window, open = true) => matchesDeadline(now + offset, open, now, window)
  assert.equal(match(0, 'overdue'), true)
  assert.equal(match(1, 'overdue'), false)
  assert.equal(match(-1, 'overdue', false), false)
  assert.equal(match(-1, 'all', false), true)
  for (const [window, hours, rank] of [
    ['24h', 24, 1],
    ['48h', 48, 2],
    ['7d', 168, 3],
  ]) {
    const end = hours * hour
    assert.equal(match(end, window), true)
    assert.equal(match(0, window), false)
    assert.equal(match(end + 1, window), false)
    assert.equal(match(end, window, false), false)
    assert.equal(urgencyRank(now + end, true, now), rank)
    assert.equal(urgencyRank(now + end + 1, true, now), rank + 1)
    const due = new Date(now + end + 500).toISOString()
    assert.equal(nextWorkspaceTick([{ due }], now), now + 500)
  }
  assert.equal(match(168 * hour, 'later'), false)
  assert.equal(match(168 * hour + 1, 'later'), true)
})

test('today follows local midnight even across clock changes', () => {
  for (const day of ['2026-03-08', '2026-11-01', '2026-10-25', '2026-03-29', '2026-12-31']) {
    const start = new Date(day + 'T00:00:00').getTime()
    const end = new Date(start).setHours(24, 0, 0, 0)
    assert.ok(matchesDeadline(end - 1, true, start, 'today'))
    assert.equal(matchesDeadline(end, true, start, 'today'), false)
    assert.equal(matchesDeadline(start, true, start, 'today'), false)
    assert.equal(matchesDeadline(end - 1, true, start, '24h'), end - start <= 24 * hour)
  }
})

test('urgency places open tasks first, then uses highest probability and earliest deadline in each group', () => {
  const rows = [
    [25, 0.99],
    [23, 0.6],
    [0, 0.01],
    [3, 0.6],
    [8, 0.9],
    [15, 1, 'Graded'],
    [240, 0.5],
    [-2, 0.7, 'Completed'],
  ].map(([hours, p, state = 'Open'], i) => ({
    id: String(i),
    task: { id: String(i), due: new Date(now + hours * hour).toISOString() },
    who: { name: 'Test' },
    state,
    risk: { probability: p },
  }))
  const saved = structuredClone(rows)
  for (const first of [false, true]) {
    const result = sortSignals(rows, 'Deadline urgency', first, now)
    assert.deepEqual(
      result.map((r) => r.id),
      ['2', '4', '3', '1', '0', '6', '5', '7'],
    )
    assert.deepEqual(rows, saved)
  }
})
test('deadline settings are scoped to the student and reset gracefully with closed statuses', () => {
  const state = { viewer: 'student-A', sort: 'Deadline urgency', deadline: '24h' }
  const read = (s, viewer = s.viewer) => readSignalList(new URLSearchParams(), s, viewer)
  assert.equal(read(state).deadline, '24h')
  assert.equal(read(state).sort, state.sort)
  assert.equal(read(state, 'student-B').deadline, 'all')
  assert.equal(read({ ...state, viewer: 'instructor' }).deadline, 'all')
  assert.equal(read({ ...state, status: ['Graded'] }).deadline, 'all')
  assert.equal(read({ ...state, deadline: 'constructor' }).deadline, 'all')
  assert.equal(parseSignalOrder(state.sort, false), 'Highest risk')
})
