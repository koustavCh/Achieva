import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deadlineWarning, editorTime, sessionDetails } from './planner-time.ts'

test('unchanged local minutes preserve both repeated times and seconds, and skip missing times', () => {
  const old = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    for (const hour of ['05', '06']) {
      const time = '2027-11-07T' + hour + ':30:35.123Z'
      assert.equal(editorTime('2027-11-07T01:30', time).toISOString(), time)
    }
    assert.equal(
      editorTime('2027-11-07T02:30', '2027-11-07T06:30:00Z').toISOString(),
      '2027-11-07T07:30:00.000Z',
    )
    assert.ok(Number.isNaN(+editorTime('2027-03-14T02:15')))
  } finally {
    if (old) process.env.TZ = old
    else delete process.env.TZ
  }
})
test('the entire study session is checked against the deadline', () => {
  const due = Date.now()
  assert.equal(deadlineWarning(due - 900000, 15, due), '')
  assert.match(deadlineWarning(due - 900000, 16, due), /ends after/)
  assert.match(deadlineWarning(due, 15, due), /starts at/)
  assert.match(deadlineWarning(due + 1, 15, due), /after/)
})
test('identical session titles and times have distinct course and reference labels', () => {
  const plans = ['a000000', 'b000000', 'c000000'].map((id, i) => ({
    id,
    title: 'Review',
    start: '2027-01-26T16:00:00Z',
    minutes: 45,
    courseId: i === 2 ? 'bio' : 'cs',
  }))
  const describe = sessionDetails(
    plans,
    new Map([
      ['cs', 'CS 301'],
      ['bio', 'BIO 115'],
    ]),
  )
  assert.equal(new Set(plans.map((p) => describe(p))).size, 3)
  for (const p of plans) assert.match(describe(p), /2027.*45 min/)
})

import { plannerDate, plannerPath } from './planner-time.ts'
test('view links preserve the selected local date over a year boundary', () => {
  for (const month of [0, 11]) {
    const day = new Date(2027, month, 1, 0, 1)
    for (const mode of ['week', 'all']) {
      const url = new URL(plannerPath(mode, day), 'https://sample.invalid')
      assert.equal(url.searchParams.get('view') ?? 'week', mode)
      assert.equal(plannerDate(url.search).toDateString(), day.toDateString())
    }
  }
  assert.equal(plannerDate('?date=2026-02-29'), undefined)
})
import { calendarView, moveCalendar, monthDays } from './planner-time.ts'
test('365 calendar months have complete weeks, leap dates and correct month-end navigation', () => {
  for (let i = 0; i < 365; i++) {
    const day = new Date(2010, i, 1, 12)
    const last = new Date(2010, i + 1, 0, 12)
    const grid = monthDays(day)
    assert.equal(grid.length % 7, 0)
    assert.equal(grid[0].getDay(), 1)
    assert.equal(grid.at(-1).getDay(), 0)
    assert.equal(grid.filter((d) => d.getMonth() === day.getMonth()).length, last.getDate())
    assert.equal(moveCalendar('month', last, 1).getMonth(), (i + 1) % 12)
    assert.equal(moveCalendar('day', last, 1).getDate(), 1)
    for (const mode of ['day', 'week', 'month', 'all']) {
      const query = plannerPath(mode, day).split('?')[1]
      assert.equal(calendarView(query), mode)
    }
  }
  assert.equal(calendarView('?view=bogus'), 'week')
  assert.equal(moveCalendar('month', new Date(2028, 0, 31), 1).getDate(), 29)
})
