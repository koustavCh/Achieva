import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { meetingProblem, meetingsForDay, meetingsForCourse } from './class-meetings.ts'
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
