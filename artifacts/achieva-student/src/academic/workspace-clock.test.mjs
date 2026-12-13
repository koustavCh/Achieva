import test from 'node:test'
import assert from 'node:assert/strict'
import { nextWorkspaceTick, previewsMatch, readUpdatedPreviews } from './workspace-clock.ts'
import { upcomingTasks } from './overview-data.ts'
import { calculateRisks } from './risk.ts'
import { deadline } from './grade-filters.ts'

const at = new Date(2027, 0, 12, 11).getTime()
const iso = (ms) => new Date(ms).toISOString()
const studentId = 'A'
const courseId = 'C'
const data = {
  students: [{ id: studentId, courseIds: [courseId] }],
  tasks: [
    { id: 'Q', kind: 'Quiz', courseId, maxPoints: 100, due: iso(at) },
    { id: 'E', kind: 'Exam', courseId, maxPoints: 100, due: iso(at + 5 * 86_400_000) },
  ],
  grades: [{ studentId, taskId: 'Q', points: 25 }],
  completed: {},
}
const before = calculateRisks(data, at - 1)
const after = calculateRisks(data, at)
const preview = { studentId, taskId: 'E', status: 'preview', id: 'p' }

test('Overview and Gradebook cross a deadline at the same instant and schedule local midnight', () => {
  assert.equal(nextWorkspaceTick(data.tasks, at - 250), at)
  for (const delta of [-1, 0, 1]) {
    const current = at + delta
    const upcoming = upcomingTasks(data.tasks, current).some((task) => task.id === 'Q')
    assert.equal(upcoming, deadline(at, current) !== 'Past due')
    assert.equal(upcoming, delta < 0)
  }
  const midnight = new Date(at).setHours(24, 0, 0, 0)
  assert.equal(nextWorkspaceTick([], midnight - 400), midnight)
  assert.equal(nextWorkspaceTick([], at), at + 60_000)
  for (const days of [2, 7]) {
    assert.equal(nextWorkspaceTick([{ due: iso(at + days * 86_400_000) }], at - 3000), at)
  }
})

test('risk changes refresh only open pairs and preserve previous delivery receipts', () => {
  assert.equal(before.find((r) => r.taskId === 'E').level, 'Low')
  assert.equal(after.find((r) => r.taskId === 'E').level, 'High')
  assert.equal(previewsMatch(data, before, []), true)
  assert.equal(previewsMatch(data, after, []), false)
  assert.equal(previewsMatch(data, after, [preview]), true)
  assert.equal(previewsMatch(data, before, [preview]), false)
  assert.equal(previewsMatch(data, before, [{ ...preview, status: 'sent' }]), true)
  assert.equal(previewsMatch(data, after, [{ ...preview, status: 'sent' }]), true)
  assert.equal(previewsMatch(data, after, [{ ...preview, status: 'failed' }]), true)
  assert.equal(previewsMatch({ ...data, completed: { A: ['E'] } }, after, []), true)
  assert.equal(previewsMatch({ ...data, grades: [...data.grades, preview] }, after, []), true)
})

test('the read-only refresh accepts matching mail only for the original workspace snapshot', async (t) => {
  const snapshot = { version: 7, ownerName: 'Demo', data, mail: [] }
  const signal = new AbortController().signal
  const latest = { ...snapshot, mail: [preview] }
  const get = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/state')
    assert.deepEqual(options, { method: 'GET', cache: 'no-store', signal })
    return Response.json(latest)
  })
  assert.deepEqual(await readUpdatedPreviews(snapshot, after, signal), [preview])
  for (const change of [
    { version: 8 },
    { ownerName: 'Another' },
    { data: { ...data, grades: [] } },
  ]) {
    get.mock.mockImplementationOnce(async () => Response.json({ ...latest, ...change }))
    await assert.rejects(readUpdatedPreviews(snapshot, after, signal), /workspace changed/)
  }
  get.mock.mockImplementationOnce(async () => Response.json(snapshot))
  await assert.rejects(readUpdatedPreviews(snapshot, after, signal), /still updating/)
  get.mock.mockImplementationOnce(async () => new Response('', { status: 503 }))
  await assert.rejects(readUpdatedPreviews(snapshot, after, signal), /Could not refresh/)
  assert.deepEqual(snapshot.mail, [])
})

test('clock refresh includes the profile and reports expired access without merging data', async (t) => {
  const signal = new AbortController().signal
  const snapshot = { version: 7, ownerName: 'Demo', data, mail: [] }
  const get = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/state')
    assert.equal(options.headers['X-Achieva-Profile'], 'tab-grant')
    return Response.json({ ...snapshot, mail: [preview] })
  })
  assert.deepEqual(await readUpdatedPreviews(snapshot, after, signal, 'tab-grant'), [preview])
  get.mock.mockImplementationOnce(async () => new Response('', { status: 401 }))
  await assert.rejects(readUpdatedPreviews(snapshot, after, signal, 'tab-grant'), /Profile expired/)
})

test('queued mail expires by reservation, including retries and older records', () => {
  const queued = {
    ...preview,
    status: 'queued',
    createdAt: iso(at - 86_400_000),
    firstAttemptAt: iso(at - 3_600_000),
    reservedAt: at,
  }
  assert.equal(nextWorkspaceTick([], at, [queued]), at + 60_000)
  assert.equal(nextWorkspaceTick([], at + 60_000, [queued]), at + 90_000)
  assert.equal(previewsMatch(data, after, [queued], at + 89_999), true)
  assert.equal(previewsMatch(data, after, [queued], at + 90_000), false)
  assert.equal(nextWorkspaceTick([], at + 90_000, [queued]), at + 150_000)
  for (const status of ['sent', 'preview', 'waiting', 'failed']) {
    const entry = { ...queued, status }
    assert.equal(nextWorkspaceTick([], at + 60_000, [entry]), at + 120_000)
    assert.equal(previewsMatch(data, after, [entry], at + 90_000), true)
  }
  delete queued.reservedAt
  assert.equal(previewsMatch(data, after, [queued], at), false)
  delete queued.firstAttemptAt
  assert.equal(previewsMatch(data, after, [queued], at), false)
})
