import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { gradeTrends } from './grade-trends.ts'
import { scheduleIssues } from './planner-conflicts.ts'
import { saveSeries, shiftedStarts } from './plan-series.ts'
import { loadComponents } from './test-components.mjs'

const loader = loadComponents()
const { Context } = await import('./workspace.tsx')
const { Planner } = await import('./Planner.tsx')
loader.deregister()

const student = { id: 's', courseIds: ['c'] }
const course = { id: 'c', code: 'CS 301', name: 'Algorithms' }
function workspace(plans = []) {
  return {
    courses: [course],
    students: [student],
    grades: [],
    tasks: [],
    plans,
    reminders: [],
    completed: {},
    dismissed: [],
  }
}

function zone(t, name) {
  const before = process.env.TZ
  process.env.TZ = name
  t.after(() => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })
}

test('a skipped midnight does not move neighboring weeks or admit tomorrow’s grades', (t) => {
  zone(t, 'America/Santiago')
  // September 6 begins at 01:00. Test the chart before, on and after that day.
  const mark = (month, day, pct) => ({
    task: { due: new Date(2026, month - 1, day, 0, 30).toISOString(), kind: 'Quiz' },
    pct,
  })
  const marks = [mark(8, 30, 40), mark(8, 31, 60), mark(9, 6, 80), mark(9, 7, 100)]
  for (const [day, expected] of [
    [5, [null, null, null, 50]],
    [6, [null, null, 40, 70]],
    [12, [null, null, 50, 90]],
  ]) {
    const points = gradeTrends(marks, 4, +new Date(2026, 8, day))
    assert.deepEqual(
      points.map((p) => p.Quizzes),
      expected,
    )
  }
})

test('an overnight plan on a day starting at 01:00 checks the next class from midnight', (t) => {
  zone(t, 'America/Santiago')
  const data = workspace()
  const meetings = [{ day: 0, start: '00:10', end: '00:20', kind: 'Lab' }]
  data.courses = [{ ...course, meetings }]
  for (const sunday of [6, 13]) {
    const start = new Date(2026, 8, sunday, 23, 50)
    const check = (minutes) => scheduleIssues(data, student, [start], minutes, [])
    assert.deepEqual(check(20), [])
    for (const minutes of [21, 45])
      assert.deepEqual(check(minutes), [
        { at: +new Date(2026, 8, sunday + 1, 0, 10), kind: 'Class', detail: 'CS 301 · Lab' },
      ])
  }
})

function sessions(starts) {
  return starts.map((start, i) => ({
    id: 'plan' + i,
    seriesId: 'weekly',
    studentId: student.id,
    courseId: course.id,
    title: 'Research',
    start: new Date(start).toISOString(),
    minutes: 20,
    done: false,
  }))
}

for (const [name, previous, first, second, day, early, late, end] of [
  [
    'America/New_York',
    '2027-10-31T05:50Z',
    '2027-11-07T05:50Z',
    '2027-11-07T06:50Z',
    '2027-11-07',
    'EDT',
    'EST',
    '1:10 AM EST',
  ],
  [
    'Australia/Lord_Howe',
    '2027-03-27T14:50Z',
    '2027-04-03T14:50Z',
    '2027-04-03T15:20Z',
    '2027-04-04',
    'GMT+11',
    'GMT+10:30',
    '1:40 AM GMT+10:30',
  ],
]) {
  test(name + ' series edits preserve each occurrence and its linked reminder', (t) => {
    zone(t, name)
    for (const time of [first, second]) {
      const plans = sessions([previous, time])
      const data = workspace(structuredClone(plans))
      const lead = 15 * 60000
      data.reminders.push({
        id: 'plan-' + plans[1].id,
        studentId: student.id,
        courseId: course.id,
        title: 'Pack notes',
        at: new Date(Date.parse(time) - lead).toISOString(),
        read: false,
      })
      for (const delta of [-5 * 60000, 5 * 60000]) {
        const starts = shiftedStarts(plans, plans[0], new Date(Date.parse(previous) + delta))
        const updated = structuredClone(data)
        saveSeries(updated, plans[0], starts, plans, { keep: true, leadMs: 0, title: 'Review' })
        const expected = Date.parse(time) + delta
        assert.equal(Date.parse(updated.plans[1].start), expected)
        assert.equal(updated.reminders.length, 1)
        assert.equal(Date.parse(updated.reminders[0].at), expected - lead)
        assert.equal(updated.reminders[0].title, 'Pack notes')
      }
    }
  })

  test(
    name + ' Planner visibly distinguishes repeated starts and a clock change during a plan',
    (t) => {
      zone(t, name)
      globalThis.window = { location: { search: '' } }
      t.after(() => {
        delete globalThis.window
      })
      const ordinary = day + 'T10:00'
      const value = {
        student,
        data: workspace(sessions([first, second, ordinary])),
        view: 'student',
        risks: [],
        scope: { ids: [], match: 'any' },
      }
      for (const view of ['day', 'week', 'month', 'all']) {
        window.location.search = '?view=' + view + '&date=' + day
        const html = renderToStaticMarkup(
          createElement(Context.Provider, { value }, createElement(Planner)),
        )
        // Check the visible clocks, never the pre-existing accessible edit labels.
        const clocks = [...html.matchAll(/<div class="study-time">(.*?)<\/div>/g)].map((m) =>
          m[1].replace(/<strong>.*?<\/strong>/, ''),
        )
        assert.equal(clocks.length, 3)
        assert.equal(
          clocks[0],
          '1:50 AM ' + early + (view === 'day' ? '<small>until ' + end + '</small>' : ''),
        )
        assert.equal(
          clocks[1],
          '1:50 AM ' + late + (view === 'day' ? '<small>until 2:10 AM</small>' : ''),
        )
        assert.equal(
          clocks[2],
          '10:00 AM' + (view === 'day' ? '<small>until 10:20 AM</small>' : ''),
        )
      }
    },
  )
}
