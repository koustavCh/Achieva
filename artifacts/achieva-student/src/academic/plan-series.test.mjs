import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
import { followingPlans, repeatStarts, saveSeries, shiftedStarts } from './plan-series.ts'
import { linkedReminder, removePlans, setPlanDone } from './plan-actions.ts'
import { workspaceUpdate } from './workspace-update.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { seedData } = await import('./seed.ts')
const { applyStudentChanges, studentData } = await import('../../server/student-access.ts')
const { validate } = await import('../../server/validation.ts')
hooks.deregister()

const start = new Date('2027-01-10T14:00:00Z')
const first = {
  id: 'first',
  studentId: 'st-01',
  title: 'Study',
  courseId: 'cs-301',
  taskId: 'cs-301-next0',
  start: start.toISOString(),
  minutes: 45,
  done: false,
}
const alarm = { leadMs: 15 * 60000, title: 'Start soon' }

test('first session included, no repeats by default, count enforced', () => {
  assert.deepEqual(repeatStarts(start, 'none', 0), [start])
  assert.equal(repeatStarts(start, 'daily', 52).length, 52)
  for (const n of [1, 0, 1.5, NaN, 53, Infinity])
    assert.throws(() => repeatStarts(start, 'weekly', n), /2 to 52/)
  assert.throws(() => repeatStarts(new Date('invalid'), 'none', 1), /valid start/)
})

test('repeats and forward edits respect local time, including both clock changes', () => {
  const old = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    const days = repeatStarts(new Date(2027, 2, 13, 10), 'daily', 3)
    assert.deepEqual(
      days.map((d) => d.getHours()),
      [10, 10, 10],
    )
    assert.equal(days[1] - days[0], 23 * 3600000)
    const weeks = repeatStarts(new Date(2027, 9, 31, 10), 'weekly', 3)
    assert.deepEqual(
      weeks.map((d) => d.getHours()),
      [10, 10, 10],
    )
    assert.equal(weeks[1] - weeks[0], 169 * 3600000)
    assert.throws(() => repeatStarts(new Date(2027, 2, 13, 2, 30), 'daily', 2), /skipped hour/)
    const plans = days.map((d, i) => ({ ...first, id: 'p' + i, start: d.toISOString() }))
    const shifted = shiftedStarts(plans, plans[0], new Date(2027, 2, 12, 11))
    assert.deepEqual(
      shifted.map((d) => [d.getDate(), d.getHours()]),
      [
        [12, 11],
        [13, 11],
        [14, 11],
      ],
    )
    assert.throws(
      () => shiftedStarts(plans, plans[0], new Date(2027, 2, 13, 2, 30)),
      /skipped hour/,
    )
    const second = new Date('2027-11-07T06:30:00.000Z')
    const last = { ...first, id: 'other', start: second.toISOString() }
    assert.deepEqual(shiftedStarts([first, last], first, start), [start, second])
    assert.equal(+repeatStarts(second, 'weekly', 2)[0], +second)
  } finally {
    if (old) process.env.TZ = old
    else delete process.env.TZ
  }
})

test('following includes only unfinished matching sessions at or after this one', () => {
  const anchor = { ...first, seriesId: 'same' }
  const target = { ...anchor, id: 'following', start: new Date(+start + 3600000).toISOString() }
  const others = [
    { studentId: 'st-02' },
    { seriesId: 'another' },
    { taskId: 'else' },
    { courseId: 'bio-115' },
    { start: new Date(+start - 60000).toISOString() },
    { done: true },
  ].map((diff, i) => ({ ...anchor, id: 'skip' + i, ...diff }))
  const rows = [target, ...others, anchor]
  assert.deepEqual(followingPlans(rows, anchor), [anchor, target])
  assert.deepEqual(followingPlans(rows, first), [first])
  assert.deepEqual(followingPlans(rows, others.at(-1)), [others.at(-1)])
  assert.equal(rows[0], target)
})

test('one reminder per occurrence, single-session edits and paused/absent reminders survive a forward edit', () => {
  const d = { plans: [], reminders: [], tasks: [] }
  const starts = repeatStarts(start, 'daily', 5)
  saveSeries(d, first, starts, [], alarm)
  assert.equal(d.plans.length, 5)
  assert.equal(new Set(d.plans.map((p) => p.id)).size, 5)
  assert.equal(new Set(d.plans.map((p) => p.seriesId)).size, 1)
  assert.equal(new Set(d.reminders.map((r) => r.id)).size, 5)
  assert.ok(d.plans[0].seriesId)
  for (const p of d.plans) {
    const r = linkedReminder(d, p)
    assert.equal(Date.parse(p.start) - Date.parse(r.at), alarm.leadMs)
    assert.equal(r.read, false)
  }
  const [one, two, three, four, five] = d.plans
  setPlanDone(d, three.id, true)
  linkedReminder(d, two).read = true
  saveSeries(d, { ...four, minutes: 90 }, [starts[3]], [four])
  assert.equal(d.reminders.length, 4)
  assert.equal(linkedReminder(d, four), undefined)
  const fifthAlarm = linkedReminder(d, five)
  fifthAlarm.title = 'Custom'
  fifthAlarm.at = new Date(+starts[4] - 1800000).toISOString()
  fifthAlarm.read = true
  const targets = followingPlans(d.plans, two)
  assert.deepEqual(
    targets.map((t) => t.id),
    [two.id, four.id, five.id],
  )
  saveSeries(d, { ...two, minutes: 75 }, shiftedStarts(targets, two, starts[1]), targets, {
    ...alarm,
    keep: true,
  })
  assert.equal(d.plans.filter((p) => p.minutes === 75).length, 3)
  assert.ok(linkedReminder(d, two).read)
  assert.ok(linkedReminder(d, three).read)
  assert.equal(linkedReminder(d, four), undefined)
  assert.deepEqual(linkedReminder(d, five), fifthAlarm)
  assert.equal(d.plans.find((p) => p.id === one.id).minutes, 45)
  const next = followingPlans(d.plans, two)
  saveSeries(d, two, shiftedStarts(next, two, new Date(+starts[1] + 60000)), next, {
    ...alarm,
    keep: true,
  })
  assert.equal(linkedReminder(d, two).read, false)
  assert.equal(linkedReminder(d, five).read, false)
  assert.equal(Date.parse(linkedReminder(d, five).at), Date.parse(fifthAlarm.at) + 60000)
  const ids = new Set(next.map((p) => p.id))
  removePlans(d, one.studentId, (p) => ids.has(p.id))
  assert.deepEqual(d.plans, [one, three])
  assert.deepEqual(
    d.reminders.map((r) => r.id),
    ['plan-' + one.id, 'plan-' + three.id],
  )
})

test('invalid sets cannot write partial changes or alter another student’s plan', () => {
  const orig = { ...first, studentId: 'st-02' }
  const d = { plans: [orig], reminders: [], tasks: [] }
  assert.throws(() => saveSeries(d, first, [start], [orig], alarm))
  assert.throws(() => saveSeries(d, first, [start, new Date('invalid')], [], alarm))
  assert.deepEqual(d.plans, [orig])
  assert.deepEqual(d.reminders, [])
})

test('student updates survive the API projection and reject invalid group identifiers', () => {
  const d = seedData()
  d.plans.push({ ...first, studentId: 'st-02', id: 'private' })
  const own = studentData(d, first.studentId)
  const draft = structuredClone(own)
  saveSeries(draft, first, repeatStarts(start, 'weekly', 4), [], alarm)
  const wire = JSON.parse(JSON.stringify(workspaceUpdate(own, draft)))
  const merged = applyStudentChanges(d, first.studentId, wire)
  validate(merged, d)
  const created = studentData(merged, first.studentId).plans.filter((p) => p.seriesId)
  assert.equal(created.length, 4)
  assert.equal(followingPlans(created, created[0]).length, 4)
  assert.deepEqual(
    merged.plans.find((p) => p.id === 'private'),
    d.plans.at(-1),
  )
  for (const bad of [1, '', 'bad id', null, 'a'.repeat(129)]) {
    created[0].seriesId = bad
    assert.throws(() => validate(merged, d), /series ID/)
  }
})

test('keeping reminder intervals follows a plan rename but preserves custom reminder names', () => {
  const d = { plans: [], reminders: [], tasks: [] }
  const starts = repeatStarts(start, 'daily', 3)
  saveSeries(d, first, starts, [], { ...alarm, title: first.title })
  const [one, two, three] = d.plans
  linkedReminder(d, two).title = 'Other name'
  linkedReminder(d, one).read = true
  saveSeries(d, { ...one, title: 'Revised' }, starts, d.plans, { ...alarm, keep: true })
  assert.equal(linkedReminder(d, one).title, 'Revised')
  assert.equal(linkedReminder(d, one).read, true)
  assert.equal(linkedReminder(d, two).title, 'Other name')
  assert.equal(linkedReminder(d, three).title, 'Revised')
})
