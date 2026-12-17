import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { courseMatches, courseSummary, compareCourses } from './course-list.ts'
import { activeWorkspace, removeEmptyCourse, sectionDependencies } from './course-records.ts'
import { normalizeScope, unrestricted } from './course-scope.ts'
import { gradeKey, gradeRows, gradeScope, gradeTaskLabels } from './grade-filters.ts'
import { readGradeLink } from './gradebook-link.ts'
import { gradeEntryHint, upcomingTasks } from './overview-data.ts'
import { alertsFor } from './plan-actions.ts'
import { calculateRisks } from './risk.ts'
import { rosterRows } from './roster.ts'
import { signalLink } from './signal-link.ts'
import { signalFocus } from './signal-list.ts'
import { signalTaskLabels } from './signal-task-labels.ts'
import { workspaceUpdate } from './workspace-update.ts'

// The Worker bundles extensionless TypeScript imports. Match that resolution
// for the server half of each round trip, then restore Node's usual behavior.
const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { applyChanges } = await import('../../server/changes.ts')
const { validate } = await import('../../server/validation.ts')
const { studentData } = await import('../../server/student-access.ts')
hooks.deregister()

const now = Date.parse('2027-03-18T12:00:00Z')
const shared = { ids: ['fall', 'spring'], match: 'all' }
const spring = { ids: ['spring'], match: 'any' }
const ids = (list) => list.map((item) => item.id)
const section = {
  code: 'STAT 210',
  name: 'Probability',
  instructor: 'Ada Chen',
  section: '01',
  room: 'Math 21',
  color: 'green',
}

function sample() {
  const person = (id, courseIds) => ({
    id,
    name: id,
    email: id + '@example.com',
    year: 'Year 2',
    courseIds,
    emailOptIn: false,
    demo: true,
  })
  const task = (id, courseId, due) => ({
    id,
    courseId,
    due,
    title: 'Review',
    kind: 'Quiz',
    maxPoints: 10,
  })
  const start = '2027-03-15T10:00:00.000Z'
  const data = {
    courses: [
      { ...section, id: 'fall', semester: 'Fall', year: 2026 },
      { ...section, id: 'spring', semester: 'Spring', year: 2027 },
    ],
    students: [
      person('Ava', ['fall', 'spring']),
      { ...person('Bo', ['spring']), enrolledAt: { spring: start } },
    ],
    tasks: [
      task('prior', 'fall', '2026-12-12T16:00:00Z'),
      task('early', 'spring', '2027-03-15T09:59:59.999Z'),
      task('boundary', 'spring', start),
      task('next', 'spring', '2027-03-19T10:00:00Z'),
    ],
    grades: [
      { studentId: 'Ava', taskId: 'prior', points: 5 },
      { studentId: 'Ava', taskId: 'early', points: 10 },
      { studentId: 'Ava', taskId: 'boundary', points: 8 },
      { studentId: 'Bo', taskId: 'boundary', points: 6 },
    ],
    plans: [
      {
        id: 'study',
        studentId: 'Ava',
        courseId: 'spring',
        taskId: 'next',
        title: 'Study for review',
        start: '2027-03-18T19:00:00Z',
        minutes: 60,
        done: false,
      },
    ],
    reminders: [
      {
        id: 'plan-study',
        studentId: 'Ava',
        courseId: 'spring',
        taskId: 'next',
        at: '2027-03-18T18:30:00Z',
        title: 'Prepare',
        read: false,
      },
      { id: 'personal', studentId: 'Ava', at: '2027-03-18T20:00:00Z', title: 'Read', read: false },
    ],
    completed: {},
    preferences: { 'Ava:favorite:spring': 'yes' },
    dismissed: [],
    emailEnabled: false,
  }
  validate(data)
  return data
}

function save(before, edit) {
  const after = structuredClone(before)
  edit(after)
  const diff = JSON.parse(JSON.stringify(workspaceUpdate(before, after)))
  const result = applyChanges(before, diff)
  validate(result, before)
  return result
}

function gradebook(data, scope, query) {
  const link = readGradeLink(new URLSearchParams(query))
  const result = gradeScope(data, scope, link)
  const marks = new Map(data.grades.map((g) => [gradeKey(g), g]))
  const rows = gradeRows(result.students, result.activeTasks, marks, '', [], now)
  return { ...result, rows }
}

test('new sections start empty, accept edits, disambiguate repeated course codes and reject duplicates', () => {
  const original = sample()
  const added = save(original, (d) =>
    d.courses.push({ ...d.courses[1], id: 'second', section: '02' }),
  )
  assert.equal(
    gradeEntryHint(added.students, added.tasks, { ids: ['second'], match: 'any' }),
    'Change the course filter or add a student.',
  )
  assert.deepEqual(sectionDependencies(added, 'second'), {
    students: 0,
    tasks: 0,
    plans: 0,
    reminders: 0,
  })
  const edited = save(added, (d) =>
    Object.assign(d.courses[2], { room: 'Online', instructor: 'Sam Yu' }),
  )
  assert(courseMatches(edited.courses[2], 'stat210 online yu spring 2027'))
  const view = activeWorkspace(edited)
  assert.equal(new Set(view.courses.map((c) => c.code)).size, 3)
  assert(view.courses[2].code.includes('02'))
  assert(edited.courses.every((c) => c.code === 'STAT 210'))
  assert.throws(
    () => save(edited, (d) => Object.assign(d.courses[2], { code: 'Stat210', section: '1' })),
    /already exist/i,
  )
  assert.throws(
    () =>
      save(edited, (d) => {
        d.courses[2].year = 2027.5
      }),
    /year/i,
  )
  assert.throws(() => save(edited, (d) => removeEmptyCourse(d, 'spring')), /Archive/)
  const removed = save(edited, (d) => removeEmptyCourse(d, 'second'))
  assert.deepEqual(removed, original)
})

test('gradebook and risk links target the chosen semester, roster intersection and assignment cutoff', () => {
  const catalog = sample(),
    view = activeWorkspace(catalog)
  const [older, newer] = catalog.courses
  const summary = courseSummary(view, newer, shared)
  const all = courseSummary(view, newer, spring)
  assert.equal(all.avg, '80.0%')
  assert.equal(summary.avg, '90.0%')
  assert(compareCourses(summary, courseSummary(view, older, shared), 'latest') < 0)
  assert.deepEqual(ids(upcomingTasks(view.tasks, now)), ['next'])
  const signals = calculateRisks(catalog, now)
  const byStudent = rosterRows(view, signals, shared, '', [])
  assert.deepEqual(ids(byStudent.map((row) => row.s)), ids(summary.roster))
  assert.deepEqual(byStudent[0].byCourse.get('spring'), [100, 80])
  assert.deepEqual(byStudent[0].byCourse.get('fall'), [50])
  const grade = gradebook(view, shared, 'focusCourse=spring&task=early')
  assert.deepEqual(
    grade.rows.map((r) => [r.s.id, r.t.id, r.value]),
    [['Ava', 'early', 100]],
  )
  assert.equal(signalLink(view, shared, 'Bo', 'next', 'spring').outside, true)
  assert.equal(signalLink(view, shared, 'Ava', 'next', 'spring').task.id, 'next')
  const gradeText = gradeTaskLabels(view)
  const signalText = signalTaskLabels(view.tasks, view.courses)
  for (const task of view.tasks) {
    const term = task.courseId === 'fall' ? 'Fall 2026' : 'Spring 2027'
    assert(gradeText(task).includes(term))
    assert(signalText(task).course.includes(term))
  }
  const late = gradebook(view, spring, 'focusCourse=spring&student=Bo')
  const learner = courseSummary(view, newer, spring, view.students[1])
  assert.deepEqual(ids(learner.tasks), ['boundary', 'next'])
  assert.deepEqual(ids(late.activeTasks).sort(), ['boundary', 'next'])
  assert.equal(signalLink(view, spring, 'Bo', 'early', 'spring').blocked, 'task')
  const forecast = signals.filter((r) => r.studentId === 'Bo')
  assert.deepEqual(
    forecast.map((r) => [r.taskId, r.priorCount]),
    [
      ['boundary', 0],
      ['next', 1],
    ],
  )
  assert.equal(signals.find((r) => r.studentId === 'Ava' && r.taskId === 'next').priorCount, 2)
  assert.throws(
    () => save(catalog, (d) => d.grades.push({ studentId: 'Bo', taskId: 'early', points: 8 })),
    /enrollment/,
  )
})

test('an archived semester leaves active screens, rejects stale links, and restores without losing work', () => {
  const original = sample()
  const archived = save(original, (d) => {
    d.courses[1].archived = true
  })
  const view = activeWorkspace(archived)
  const scope = normalizeScope(shared, ids(view.courses))
  assert.deepEqual(scope, { ids: ['fall'], match: 'any' })
  assert.deepEqual(upcomingTasks(view.tasks, now), [])
  assert.deepEqual(
    rosterRows(view, calculateRisks(archived, now), scope, '', []).map((r) => [r.s.id, r.mean]),
    [['Ava', 50]],
  )
  const stale = gradebook(view, scope, 'focusCourse=spring&task=next')
  assert.equal(stale.unavailableCourse, true)
  assert.equal(stale.rows.length, 0)
  assert.equal(signalFocus('spring', ids(view.courses), unrestricted).outside, true)
  assert.equal(signalLink(view, unrestricted, 'Ava', 'next', 'spring').blocked, 'task')
  const risks = calculateRisks(archived, now)
  assert.deepEqual(
    risks.map((r) => r.taskId),
    ['prior'],
  )
  assert.deepEqual(ids(alertsFor(view, 'Ava', risks, now)), ['personal'])
  assert.equal(view.plans.length, 0)
  assert.equal(courseSummary(archived, archived.courses[1], unrestricted).avg, '80.0%')
  assert.throws(
    () =>
      save(archived, (d) => {
        d.grades[1].points = 3
      }),
    /Restore/,
  )
  const changed = save(archived, (d) => {
    d.grades[0].points = 7
  })
  const restored = save(changed, (d) => {
    delete d.courses[1].archived
  })
  assert.equal(restored.grades[0].points, 7)
  original.grades[0].points = 7
  assert.deepEqual(restored, original)
  const active = activeWorkspace(restored)
  assert.equal(gradebook(active, spring, 'focusCourse=spring').rows.length, 5)
  assert.equal(alertsFor(active, 'Ava', calculateRisks(restored, now), now).length, 3)
})

test('task creation only suggests active sections matching a selected student', () => {
  const data = sample()
  data.courses.unshift({ ...data.courses[0], id: 'other', section: '02' })
  data.courses.find((c) => c.id === 'fall').archived = true
  const view = activeWorkspace(data)
  assert.equal(gradebook(view, unrestricted, 'student=Ava').defaultTaskCourse, 'spring')
  assert.equal(gradebook(view, unrestricted, 'focusCourse=fall').defaultTaskCourse, undefined)
  assert.equal(gradebook(view, unrestricted, '').defaultTaskCourse, 'other')
  data.courses.find((c) => c.id === 'spring').archived = true
  const remaining = activeWorkspace(data)
  assert.deepEqual(ids(remaining.students), ['Ava', 'Bo'])
  assert.equal(gradebook(remaining, unrestricted, 'student=Ava').defaultTaskCourse, undefined)
  assert.equal(gradebook(remaining, unrestricted, 'student=Bo').defaultTaskCourse, undefined)
  assert.equal(gradebook(remaining, unrestricted, '').defaultTaskCourse, 'other')
})

for (const kind of ['circle', 'favorite']) {
  test('removing an empty course preserves a longer legacy course ID with ' + kind, () => {
    const data = sample()
    const other = 'lab:' + kind + ':bio'
    data.courses.push(
      { ...data.courses[1], id: 'bio', section: '03' },
      { ...data.courses[1], id: other, section: '04' },
    )
    data.students[0].courseIds.push(other)
    for (const field of ['circle', 'favorite']) {
      data.preferences['Ava:' + field + ':' + other] = 'yes'
      data.preferences['Bo:' + field + ':bio'] = 'yes'
    }
    validate(data)
    const before = studentData(data, 'Ava').preferences
    assert.equal(before['Ava:' + kind + ':' + other], 'yes')
    const result = save(data, (d) => removeEmptyCourse(d, 'bio'))
    assert.deepEqual(studentData(result, 'Ava').preferences, before)
    assert.equal(result.preferences['Bo:circle:bio'], undefined)
    assert.equal(result.preferences['Bo:favorite:bio'], undefined)
    assert.deepEqual(result.preferences, before)
  })
}

test('an enrolled preference survives a second possible owner on an empty course', () => {
  const data = sample()
  const other = 'lab:circle:bio'
  data.courses.push(
    { ...data.courses[1], id: 'bio', section: '03' },
    { ...data.courses[1], id: other, section: '04', archived: true },
  )
  data.students[0].courseIds.push(other)
  data.students.push({ ...data.students[0], id: 'Ava:favorite:lab', email: 'lab@example.org', courseIds: ['fall'] })
  const key = 'Ava:favorite:' + other
  data.preferences[key] = 'yes'
  validate(data)
  const result = save(data, (d) => removeEmptyCourse(d, 'bio'))
  assert.equal(result.preferences[key], 'yes')
  const restored = save(result, (d) => { d.courses.find((c) => c.id === other).archived = false })
  assert.equal(studentData(restored, 'Ava').preferences[key], 'yes')
})

test('deleting the legacy course target preserves both longer learner IDs and weekly goals', () => {
  const data = sample()
  data.courses.push({ ...data.courses[1], id: 'target', section: '03' })
  const learners = ['Ava:favorite', 'Ava:circle']
  for (const [index, id] of learners.entries()) {
    data.students.push({
      ...data.students[0],
      id,
      email: 'student' + index + '@example.org',
      courseIds: ['spring'],
    })
    data.preferences[id + ':target'] = '20'
  }
  validate(data)
  const result = save(data, (d) => removeEmptyCourse(d, 'target'))
  for (const id of learners) assert.equal(studentData(result, id).preferences[id + ':target'], '20')
})
