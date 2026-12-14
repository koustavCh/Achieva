import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import {
  localMeetingProblem,
  meetingProblem,
  meetingsForDay,
  meetingsForCourse,
} from './class-meetings.ts'
import { workspaceUpdate } from './workspace-update.ts'
import { scheduleIssues } from './planner-conflicts.ts'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { seedData } = await import('./seed.ts')
const { studentData, applyStudentChanges } = await import('../../server/student-access.ts')
const { validate } = await import('../../server/validation.ts')
const { applyChanges } = await import('../../server/changes.ts')
hooks.deregister()
const meeting = {
  day: 0,
  kind: 'Workshop',
  start: '10:00',
  end: '11:00',
  from: '2026-12-14',
  until: '2026-12-21',
}
const monday = new Date(2026, 11, 14, 12)
const mon = (day) => new Date(2026, 11, day, 12)

test('legacy schedules follow course location until replaced or explicitly removed', () => {
  const cs = { id: 'cs-301', code: 'CS 301', room: 'Room 200' }
  assert.equal(meetingsForCourse(cs).length, 2)
  assert.equal(meetingsForDay([cs], monday)[0].room, 'Room 200')
  assert.equal(meetingsForDay([{ ...cs, room: '' }], monday)[0].room, 'Science Hall 204')
  assert.deepEqual(meetingsForDay([{ ...cs, meetings: [] }], monday), [])
  assert.deepEqual(meetingsForDay([{ ...cs, archived: true }], monday), [])
  assert.equal(meetingsForCourse({ id: 'econ-202' }).length, 1)
  assert.equal(meetingsForCourse({ id: 'new' }).length, 0)
})
test('new sections can have bounded weekly meetings, inclusive on both dates', () => {
  const section = { id: 'new', code: 'ST 321', room: 'Auditorium', meetings: [meeting] }
  for (const day of [7, 13, 15, 22, 28]) assert.deepEqual(meetingsForDay([section], mon(day)), [])
  for (const day of [14, 21]) {
    const [m] = meetingsForDay([section], mon(day))
    assert.equal(m.title, 'ST 321 · Workshop')
    assert.equal(m.room, section.room)
    assert.equal(new Date(m.start).getHours(), 10)
    assert.equal(new Date(m.finish).getHours(), 11)
  }
  for (let day = 0; day < 7; day++) {
    const c = { ...section, meetings: [{ ...meeting, day }] }
    assert.equal(meetingsForDay([c], mon(14 + day)).length, 1)
    assert.deepEqual(meetingsForDay([c], mon(14 + ((day + 1) % 7))), [])
  }
})
test('meeting validation rejects overlaps on actual shared weekdays only', () => {
  const check = (changes) => meetingProblem([meeting, { ...meeting, ...changes }])
  for (const edits of [
    { day: 1 },
    { start: '11:00', end: '12:00' },
    { until: '2026-12-07', from: undefined },
    { from: '2026-12-22', until: undefined },
  ])
    assert.equal(check(edits), '')
  assert.match(check({ start: '10:30' }), /overlap/)
  assert.match(check({ from: '2026-12-21', until: undefined }), /overlap/)
  assert.equal(
    meetingProblem([
      { ...meeting, until: '2026-12-17' },
      { ...meeting, from: '2026-12-16' },
    ]),
    '',
  )
  assert.match(
    meetingProblem([
      { ...meeting, until: '2026-12-28' },
      { ...meeting, from: '2026-12-16', until: '2026-12-23' },
    ]),
    /overlap/,
  )
})
test('workspace validation rejects malformed times, dates and unexpected fields before saving', () => {
  const data = seedData()
  for (const bad of [
    null,
    {},
    false,
    [null],
    [meeting, meeting],
    ...[
      { day: -1 },
      { day: 7 },
      { day: 1.5 },
      { start: '10:21:03' },
      { start: '24:00' },
      { end: '10:00' },
      { end: '08:00' },
      { kind: ' ' },
      { kind: 'z'.repeat(81) },
      { from: '2026-12-22' },
      { from: '2026-02-29' },
      { until: '2026-13-14' },
      { from: '2026-12-15', until: '2026-12-17' },
      { extra: 'oops' },
    ].map((x) => [{ ...meeting, ...x }]),
  ]) {
    data.courses[0].meetings = bad
    assert.throws(() => validate(data))
  }
})
test('instructor edits reach student planner and conflict detection, students cannot change schedules', () => {
  const prior = seedData(),
    next = structuredClone(prior)
  next.courses[0].meetings = [meeting]
  const saved = applyChanges(prior, workspaceUpdate(prior, next))
  validate(saved, prior)
  const student = studentData(saved, 'st-01')
  const course = student.courses.find((c) => c.id === prior.courses[0].id)
  assert.deepEqual(course.meetings, [meeting])
  assert.equal(meetingsForDay([course], monday)[0].title, course.code + ' · Workshop')
  const issues = scheduleIssues(
    student,
    student.students[0],
    [new Date(2026, 11, 14, 10, 30)],
    30,
    [],
  )
  assert.ok(issues.some((i) => i.kind === 'Class' && i.detail.includes('Workshop')))
  assert.throws(
    () => applyStudentChanges(saved, 'st-01', { fields: { courses: [] }, grades: [] }),
    /Only your own study records/,
  )
})

test('class times in a local clock gap are flagged on save without losing existing meetings', () => {
  const prior = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    const sunday = {
      ...meeting,
      day: 6,
      start: '02:30',
      end: '03:30',
      from: '2027-03-14',
      until: '2027-03-14',
    }
    assert.equal(meetingProblem([sunday]), '')
    for (const changes of [
      {},
      { start: '01:30', end: '02:15' },
      { start: '02:10', end: '02:50' },
      { from: '2027-02-01', until: '2027-05-01' },
      { from: '2027-03-07', until: undefined },
    ])
      assert.match(
        localMeetingProblem([{ ...sunday, ...changes }]),
        /Local clocks skip .*2027-03-14/,
      )
    for (const changes of [
      { start: '01:30' },
      { from: '9999-12-01', until: undefined, start: '10:00', end: '11:00' },
      { start: '03:00' },
      { from: '2027-03-07', until: '2027-03-13' },
      { from: '2027-03-15', until: '2027-03-21' },
      { from: '2027-11-07', until: '2027-11-07', start: '01:30' },
    ])
      assert.equal(localMeetingProblem([{ ...sunday, ...changes }]), '')
    const day = new Date(2027, 2, 14, 12)
    const data = seedData()
    const course = data.courses[0]
    course.meetings = [sunday]
    const [occurrence] = meetingsForDay([course], day)
    assert.match(occurrence.title, /Clock change/)
    assert.equal(occurrence.start, +new Date(2027, 2, 14, 3))
    assert.equal(occurrence.finish, +new Date(2027, 2, 14, 3, 30))
    const conflict = (minute) =>
      scheduleIssues(data, data.students[0], [new Date(2027, 2, 14, 3, minute)], 15, []).some(
        (i) => i.kind === 'Class' && i.detail.includes('Workshop'),
      )
    assert.equal(conflict(15), true)
    assert.equal(conflict(30), false)
    course.meetings = [{ ...sunday, end: '02:45' }]
    assert.equal(conflict(0), true)
    process.env.TZ = 'Etc/UTC'
    assert.equal(localMeetingProblem([sunday]), '')
    assert.doesNotMatch(meetingsForDay([course], day)[0].title, /Clock change/)
  } finally {
    if (prior === undefined) delete process.env.TZ
    else process.env.TZ = prior
  }
})
