import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localInput } from './types.ts'
import { editorTime, localDay, repeatedTimes, studyWeek, suggestedStart } from './planner-time.ts'
import { saveWeeklyGoal, studyStreak, workloadSearch, workloadWeek } from './workload.ts'
import { linkedReminder, setPlanDone } from './plan-actions.ts'
import { repeatStarts, saveSeries } from './plan-series.ts'

function zone(t, name) {
  const original = process.env.TZ
  process.env.TZ = name
  t.after(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })
}

test('unchanged goals leave concurrent grade drafts valid, including the implicit 14h goal', async () => {
  for (const current of [undefined, '14', '16']) {
    const key = 'learner:target'
    const data = { preferences: current ? { [key]: current } : {} }
    const target = Number(current) || 14
    let version = 3
    const save = async (update) => {
      update(data)
      version++
      return true
    }
    const gradeDraftVersion = version
    assert.equal(await saveWeeklyGoal(save, key, target, String(target)), true)
    assert.equal(version, gradeDraftVersion)
    assert.equal(data.preferences[key], current)
    assert.equal(await saveWeeklyGoal(async () => false, key, target, '24'), false)
    assert.equal(await saveWeeklyGoal(save, key, target, '24'), true)
    assert.equal(data.preferences[key], '24')
    assert.equal(version, gradeDraftVersion + 1)
  }
})

test('dated Workload stays pinned over Monday midnight, while This week follows the clock', (t) => {
  zone(t, 'America/New_York')
  const sunday = new Date('2026-12-13T23:59:59')
  const monday = new Date('2026-12-14T00:00')
  for (const now of [sunday, monday]) {
    const pinned = workloadWeek('?date=2026-12-02', now)
    assert.equal(localDay(pinned.days[0]), '2026-11-30')
    assert.equal(pinned.planner, '/planner?date=2026-11-30')
    assert.equal(pinned.addBlock, '/planner?date=2026-11-30&new=1')
    assert.equal(localDay(workloadWeek('?date=2026-12-14', now).days[0]), '2026-12-14')
  }
  assert.equal(localDay(workloadWeek('', sunday).days[0]), '2026-12-07')
  assert.equal(localDay(workloadWeek('', monday).days[0]), '2026-12-14')
  assert.equal(workloadWeek('', monday).addBlock, '/planner?new=1')
  assert.equal(workloadWeek('?date=2026-12-07', monday).planner, '/planner?date=2026-12-07')
})

test('paging to the current week clears the date without unpinning a Planner link', () => {
  const sunday = new Date('2026-12-13T23:59:59')
  const monday = new Date('2026-12-14T00:00')
  const back = workloadSearch(new Date('2026-12-07T12:00'), sunday)
  assert.equal(back, '')
  assert.equal(localDay(workloadWeek(back, monday).days[0]), '2026-12-14')
  const pinned = workloadSearch(monday, sunday)
  assert.equal(pinned, '?date=2026-12-14')
  assert.equal(localDay(workloadWeek('?date=2026-12-07', monday).days[0]), '2026-12-07')
})

test('a repeated-hour default preserves its instant and the alert lead on either occurrence', (t) => {
  zone(t, 'America/New_York')
  const now = new Date('2026-11-01T06:15Z')
  const suggested = suggestedStart(undefined, now)
  const when = localInput(suggested)
  assert.equal(when, '2026-11-01T01:45')
  const at = editorTime(when, suggested.toISOString())
  assert.equal(+at, +now + 30 * 60_000)
  const choices = repeatedTimes(at)
  assert.deepEqual(
    choices.map((d) => d.toISOString()),
    ['2026-11-01T05:45:00.000Z', '2026-11-01T06:45:00.000Z'],
  )
  for (const option of choices) {
    const start = editorTime(when, option.toISOString())
    const data = { plans: [], reminders: [] }
    const block = {
      id: 's1',
      studentId: 'student',
      courseId: 'bio',
      title: 'Read',
      minutes: 45,
      done: false,
    }
    saveSeries(data, block, repeatStarts(start, 'daily', 2), [], {
      leadMs: 900000,
      title: block.title,
    })
    const first = data.plans[0]
    assert.equal(first.start, option.toISOString())
    assert.equal(Date.parse(linkedReminder(data, first).at), +option - 900000)
    assert.equal(localInput(new Date(data.plans[1].start)), '2026-11-02T01:45')
  }
  assert.deepEqual(repeatedTimes(editorTime('2026-03-08T02:30')), [])
  assert.deepEqual(repeatedTimes(new Date('2026-11-01T08:15Z')), [])
})

test('partial-hour clock changes retain the actual offset and saved seconds', (t) => {
  zone(t, 'Australia/Lord_Howe')
  const saved = new Date('2026-04-04T15:15:34.250Z')
  const options = repeatedTimes(saved)
  assert.equal(options.length, 2)
  assert.equal(+options[1] - options[0], 30 * 60_000)
  assert.ok(
    options.every((d) => localInput(d) === localInput(saved) && d.getMilliseconds() === 250),
  )
})

test('weekly totals count Monday once when the previous Monday began at 1 a.m.', (t) => {
  zone(t, 'Asia/Tehran')
  const first = studyWeek(new Date('2021-03-22T12:00'))
  const next = workloadWeek('?date=2021-03-29', new Date())
  const midnight = new Date('2021-03-29T00:30')
  assert.ok(first.contains(new Date('2021-03-28T23:59:59')))
  assert.equal(first.contains(midnight), false)
  assert.equal(next.contains(midnight), true)
  assert.equal([first, next].filter((w) => w.contains(midnight)).length, 1)
})

test('future blocks completed early cannot add days to a streak, even when rescheduled', (t) => {
  zone(t, 'America/New_York')
  const saturday = new Date('2026-12-12T12:00')
  t.mock.timers.enable({ apis: ['Date'], now: +saturday })
  const data = {
    plans: [13, 14, 15].map((day) => ({
      id: String(day),
      start: '2026-12-' + day + 'T15:00Z',
      done: false,
    })),
    reminders: [],
  }
  for (const plan of data.plans) setPlanDone(data, plan.id, true)
  assert.deepEqual(studyStreak(data.plans, saturday), { days: 1, legacy: false })
  data.plans[0].start = '2026-12-11T16:00Z'
  assert.equal(studyStreak(data.plans, saturday).days, 1)
  assert.equal(studyStreak(data.plans, new Date('2026-12-15T12:00')).days, 0)
  for (const plan of data.plans) setPlanDone(data, plan.id, false)
  assert.equal(studyStreak(data.plans, saturday).days, 0)
  const older = [{ done: true, start: '2026-12-11T16:00Z' }]
  assert.deepEqual(studyStreak(older, saturday), { days: 1, legacy: true })
})
