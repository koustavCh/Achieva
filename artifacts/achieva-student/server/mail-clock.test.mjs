import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { localDatabase, migrateLocal } from './local-db.mjs'
import { emptyFilters, listMail, mailRows } from '../src/academic/mail-list.ts'
import { riskSnapshot } from '../src/academic/risk-reads.ts'
import { previewsMatch, readUpdatedPreviews } from '../src/academic/workspace-clock.ts'

const hooks = registerHooks({
  resolve(name, ctx, next) {
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, ctx)
  },
})
const { handleApi } = await import('./api.ts')
const { openProfile } = await import('./profiles.ts')
const { reconcile } = await import('./mail.ts')
hooks.deregister()

const start = new Date(2030, 0, 1, 23, 58, 30).getTime()
const iso = (offset) => new Date(start + offset).toISOString()
const studentId = 'st-01'
const courseId = 'cs-301'
const exam = (entries) => entries.find((entry) => entry.taskId === 'exam')

// A posted quiz counts only once it is due. The first two minutes therefore
// cross midnight and can contain both a Low interval and a new High.
async function fixture(t, middleScore = 10) {
  let now = start
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = { DB: localDatabase(db) }
  const owner = await openProfile(env.DB, 'fixture', 'instructor', '')
  const student = await openProfile(env.DB, 'fixture', 'student', studentId)
  const url = 'https://fixture.invalid/api/state'
  const request = (init) => handleApi(new Request(url, init), env, 'fixture', 'Test owner')
  async function state(body, token = owner.token) {
    const response = await request({
      method: body ? 'PUT' : 'GET',
      headers: { 'X-Achieva-Profile': token },
      body: JSON.stringify(body),
    })
    const value = await response.json()
    assert.equal(response.status, 200, value.error)
    return value
  }
  const { version, data } = await state()
  const task = (id, offset) => ({
    id,
    courseId,
    title: id,
    due: iso(offset),
    kind: id === 'exam' ? 'Exam' : 'Quiz',
    maxPoints: 10,
  })
  data.students = [{ ...data.students[0], courseIds: [courseId] }]
  data.tasks = [
    task('past', -86_400_000),
    task('dip', 60_000),
    task('rise', 120_000),
    task('exam', 7 * 86_400_000),
  ]
  data.grades = [5, middleScore, 2].map((points, i) => ({
    studentId,
    taskId: data.tasks[i].id,
    points,
  }))
  data.plans = []
  data.reminders = []
  data.completed = {}
  data.dismissed = []
  const initial = await state({ version, data })
  assert.equal(exam(initial.mail).createdAt, iso(0))
  assert.equal(exam(initial.mail).status, 'preview')
  return {
    state,
    initial,
    owner,
    student,
    request,
    tick: (offset) => {
      now = start + offset
    },
  }
}

for (const savedDuringLow of [false, true]) {
  test(
    'the preview restarts at the precise High transition ' +
      (savedDuringLow ? 'after an unrelated learner save' : 'without any intervening write'),
    async (t) => {
      const { state, tick, initial, owner, student, request } = await fixture(t)
      tick(59_999)
      assert.equal(exam((await state()).mail).createdAt, iso(0))
      tick(60_000)
      assert.equal(exam((await state()).mail), undefined)
      if (savedDuringLow) {
        const reminder = { id: 'notes', studentId, title: 'Notes', read: false, at: iso(300_000) }
        const updated = await state(
          {
            version: initial.version,
            changes: { fields: { reminders: [reminder] }, grades: [] },
          },
          student.token,
        )
        assert.deepEqual(updated.mail, [])
      }
      tick(119_999)
      const low = await state()
      assert.equal(exam(low.mail), undefined)
      tick(120_000)
      const restored = await state()
      assert.equal(restored.version, initial.version + Number(savedDuringLow))
      assert.equal(exam(restored.mail).createdAt, iso(120_000))
      assert.deepEqual((await state(undefined, student.token)).mail, [])
      tick(160_000)
      const snapshot = riskSnapshot(restored.data, Date.now(), undefined, true)
      const matches = (mail) =>
        previewsMatch(snapshot.data, snapshot.risks, mail, Date.now(), snapshot.highSince)
      assert.equal(matches(initial.mail), false)
      assert.equal(matches(restored.mail), true)
      const read = t.mock.method(globalThis, 'fetch', (url, init) => {
        assert.equal(url, '/api/state')
        assert.equal(init.method, 'GET')
        return request(init)
      })
      const mail = await readUpdatedPreviews(
        low,
        snapshot.risks,
        new AbortController().signal,
        owner.token,
        snapshot.highSince,
      )
      assert.equal(read.mock.callCount(), 1)
      assert.equal(exam(mail).createdAt, iso(120_000))
      const records = (key) => new Map(restored.data[key].map((item) => [item.id, item]))
      const rows = mailRows(mail, records('students'), records('tasks'), records('courses'), {
        ids: [],
        match: 'any',
      })
      assert.equal(
        listMail(rows, { ...emptyFilters, from: '2030-01-02' }, 'Newest first').length,
        1,
      )
      assert.equal(
        listMail(rows, { ...emptyFilters, through: '2030-01-01' }, 'Newest first').length,
        0,
      )
    },
  )
}

test('editing an old score does not restart an uninterrupted preview on save or reload', async (t) => {
  const { initial, state, tick } = await fixture(t, 5)
  tick(160_000)
  assert.equal(exam((await state()).mail).createdAt, iso(0))
  const edited = await state({
    version: initial.version,
    changes: { fields: {}, grades: [[studentId, 'dip', 10]] },
  })
  const snapshot = riskSnapshot(edited.data, Date.now(), undefined, true)
  assert.equal(snapshot.highSince.get(exam(snapshot.risks)), start + 120_000)
  assert.equal(exam(edited.mail).createdAt, iso(0))
  assert.equal(
    previewsMatch(edited.data, snapshot.risks, edited.mail, Date.now(), snapshot.highSince),
    true,
  )
  const refreshed = await state()
  assert.deepEqual(refreshed.mail, edited.mail)
  assert.equal(refreshed.version, initial.version + 1)
})

test('waiting, claimed, failed and accepted messages keep their original dates across risk changes', async (t) => {
  const { initial, tick } = await fixture(t)
  tick(120_000)
  const { data, risks, highSince } = riskSnapshot(initial.data, Date.now(), undefined, true)
  for (const status of ['waiting', 'queued', 'failed', 'sent']) {
    const message = { ...exam(initial.mail), status }
    if (status !== 'waiting') message.firstAttemptAt = iso(10_000)
    if (status === 'queued') message.reservedAt = start + 50_000
    assert.equal(previewsMatch(data, risks, [message], Date.now(), highSince), true)
    const [current] = reconcile(data, [message], false, undefined, Date.now(), undefined, true)
    assert.equal(current.status, status)
    assert.equal(current.createdAt, iso(0))
    assert.equal(current.firstAttemptAt, message.firstAttemptAt)
    assert.equal(current.id, message.id)
  }
})

test('a save after sleeping through Low records the actual new High, not the time of the edit', async (t) => {
  const { initial, state, tick } = await fixture(t)
  tick(160_000)
  const changed = await state({
    version: initial.version,
    changes: { fields: { mailManual: !initial.data.mailManual }, grades: [] },
  })
  assert.equal(changed.version, initial.version + 1)
  assert.equal(exam(changed.mail).createdAt, iso(120_000))
  assert.equal(exam(changed.mail).status, 'preview')
  assert.deepEqual((await state()).mail, changed.mail)
})
