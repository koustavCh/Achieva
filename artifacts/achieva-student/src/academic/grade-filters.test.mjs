import test from 'node:test'
import assert from 'node:assert/strict'
import { unrestricted } from './course-scope.ts'
import { gradeChoice, gradeIds, readGradeLink, writeGradeLink } from './gradebook-link.ts'
import {
  eligibleGradeChoices,
  deadline,
  gradeKey,
  gradeRows,
  gradeScope,
  readStatuses,
} from './grade-filters.ts'

const read = (query, state) => readGradeLink(new URLSearchParams(query), state)
const write = (link, state, prior = '') => writeGradeLink(new URLSearchParams(prior), link, state)
const ids = (rows) => rows.map((r) => r.id)
const now = new Date(2026, 6, 7, 12).getTime()
const iso = (ms) => new Date(ms).toISOString()
const tomorrow = new Date(2026, 6, 8).getTime()
const student = (id, name, courseIds) => ({ id, name, courseIds, email: id + '@example.test' })
const task = (id, courseId, kind, title, due) => ({
  id,
  courseId,
  kind,
  title,
  due: iso(due),
  maxPoints: 30,
})
const data = {
  students: [
    { ...student('a', 'Ari Fox', ['x', 'y']), enrolledAt: { x: iso(now) } },
    student('b', 'Ari Fox', ['x']),
    student('c', 'Cam Lee', ['y']),
    student('d', 'Dee Kim', ['z']),
  ],
  tasks: [
    task('q1', 'x', 'Quiz', 'Chapter 1', now - 1),
    task('q2', 'x', 'Quiz', 'Chapter 2', now),
    task('lab', 'y', 'Lab', 'Chapter 1', now + 1),
    task('exam', 'y', 'Exam', 'Midterm', tomorrow),
    task('out', 'z', 'Project', 'Midterm', tomorrow + 1),
  ],
}
const scores = [
  { studentId: 'b', taskId: 'q1', points: 0 },
  { studentId: 'a', taskId: 'q2', points: 20 },
  { studentId: 'c', taskId: 'lab', points: 30 },
  { studentId: 'a', taskId: 'exam', points: 24 },
]
const marks = new Map(scores.map((g) => [gradeKey(g), g]))
const either = { ids: ['x', 'y'], match: 'any' }
const both = { ...either, match: 'all' }
const view = (query = '', scope = unrestricted, state) =>
  gradeScope(data, scope, read(query, state))
const rows = ({ students, activeTasks }, search = '', statuses = []) =>
  gradeRows(students, activeTasks, marks, search, statuses, now)
const pairs = (list) => list.map(({ s, t }) => s.id + '-' + t.id).sort()

test('empty, single and multiple choices round-trip with distinct task and tab parameters', () => {
  const prior = 'new=1&grade=1&student=stale&taskSet=old,older&focusCourse=z&tasks=1&from=overview'
  for (const selected of [[], ['a'], ['s:1', 's_2.3-4']]) {
    assert.deepEqual(gradeIds(gradeChoice(selected)), selected)
    const student = gradeChoice(selected)
    const task = gradeChoice(selected.map((id) => 't-' + id))
    const link = { student, task, tab: 'grades', focusCourse: 'x' }
    const saved = write(link, {}, prior)
    assert.deepEqual(read(saved), link)
    const params = new URLSearchParams(saved)
    assert.equal(params.get('from'), 'overview')
    for (const key of ['new', 'grade', 'tasks']) assert.equal(params.has(key), false)
    for (const key of ['student', 'task']) {
      assert.equal(params.has(key), selected.length === 1)
      assert.equal(params.has(key + 'Set'), selected.length > 1)
    }
    const cleared = write(read(''), {}, saved)
    assert.equal(cleared, 'from=overview')
  }
})

test('malformed or ambiguous student and task lists remain restricted through reload', () => {
  for (const [key, id, other] of [
    ['student', 'a', 'b'],
    ['task', 'q1', 'q2'],
  ]) {
    const packed = key + 'Set='
    const valid = packed + id + ',' + other
    const invalid = [
      key + '=',
      key + '=' + id + '&' + key + '=' + other,
      valid + '&' + key + '=' + id,
      valid + '&' + valid,
      ...[
        '',
        id,
        ',',
        id + ',',
        ',' + id,
        id + ',' + id,
        id + ',%25',
        id + ',bad+id',
        id + ',' + 'x'.repeat(129),
        '@',
      ].map((value) => packed + value),
    ]
    for (const query of invalid) {
      const link = read(query)
      assert.equal(link[key], '', query)
      assert.equal(read(write(link))[key], '', query)
      assert.deepEqual(rows(view(query)), [], query)
      assert.deepEqual(rows(view(write(link))), [], query)
    }
  }
})

test('oversized student and task lists use independent history entries and fail closed without them', () => {
  const many = (prefix) => Array.from({ length: 180 }, (_, i) => prefix + ':long.identifier-' + i)
  const first = {
    student: ['a', 'b', ...many('s')],
    task: ['lab', 'exam', ...many('t')],
    tab: 'grades',
    focusCourse: null,
  }
  const second = { ...first, student: ['c', ...many('s')], task: ['q1', 'q2'] }
  const firstState = {}
  const firstURL = write(first, firstState)
  const secondState = {}
  const secondURL = write(second, secondState, firstURL)
  assert.equal(new URLSearchParams(firstURL).get('studentSet'), '@')
  assert.equal(new URLSearchParams(firstURL).get('taskSet'), '@')
  assert.equal(new URLSearchParams(secondURL).get('taskSet'), 'q1,q2')
  assert.deepEqual(read(secondURL, structuredClone(secondState)), second)
  assert.deepEqual(read(firstURL, structuredClone(firstState)), first)
  assert.deepEqual(read(write(first)), first)
  assert.deepEqual(pairs(rows(view(firstURL, unrestricted, firstState))), ['a-exam', 'a-lab'])
  for (const broken of [
    undefined,
    {},
    { student: firstState.student },
    { task: firstState.task },
    { ...firstState, student: 'a,a' },
    { ...firstState, task: ['lab', 'exam'] },
  ]) {
    assert.deepEqual(rows(view(firstURL, unrestricted, broken)), [])
  }
  assert.deepEqual(read('', firstState), read(''))
  assert.deepEqual(read('student=b&task=q2', firstState), read('student=b&task=q2'))
})

test('multiple courses and student choices restrict eligible tasks at the precise enrollment instant', () => {
  const query = 'studentSet=a,b,c,d&taskSet=q1,q2,lab,out'
  const union = view(query, either)
  assert.deepEqual(ids(union.roster), ['a', 'b', 'c'])
  assert.deepEqual(ids(union.activeTasks), ['lab', 'q2', 'q1'])
  assert.equal(union.unavailableStudents, 1)
  assert.equal(union.unavailableTasks, 1)
  assert.deepEqual(pairs(rows(union)), ['a-lab', 'a-q2', 'b-q1', 'b-q2', 'c-lab'])
  const intersection = view(query, both)
  assert.deepEqual(ids(intersection.students), ['a'])
  assert.deepEqual(ids(intersection.activeTasks), ['lab', 'q2'])
  assert.equal(intersection.unavailableStudents, 3)
  assert.equal(intersection.unavailableTasks, 2)
  assert.deepEqual(pairs(rows(intersection)), ['a-lab', 'a-q2'])
  const focus = view(query + '&focusCourse=x', both)
  assert.deepEqual(ids(focus.roster), ['a'])
  assert.deepEqual(pairs(rows(focus)), ['a-q2'])
  assert.deepEqual(pairs(rows(view(query + '&focusCourse=x', either))), ['a-q2', 'b-q1', 'b-q2'])
})

test('missing and out-of-scope selections keep only surviving matches until explicitly cleared', () => {
  const partial = view('studentSet=a,deleted&taskSet=gone,q2')
  assert.equal(partial.unavailableStudents, 1)
  assert.equal(partial.unavailableTasks, 1)
  assert.deepEqual(pairs(rows(partial)), ['a-q2'])
  for (const query of [
    'studentSet=gone,deleted',
    'taskSet=gone,deleted',
    'studentSet=b,d&taskSet=q1,q2',
    'student=a&taskSet=q1,out',
    'student=a&task=gone',
    'student=gone&task=q2',
  ]) {
    const scoped = view(query, both)
    assert.ok(scoped.unavailableStudents || scoped.unavailableTasks)
    assert.deepEqual(rows(scoped), [], query)
  }
  assert.deepEqual(pairs(rows(view('student=a'))), ['a-exam', 'a-lab', 'a-q2'])
})

test('Tasks retains student and course scope, ignores grade-only task choices and supports task drilldown', () => {
  const link = read('studentSet=a,c&taskSet=lab,missing')
  const tasksURL = write({ ...link, tab: 'tasks' })
  const tasks = view(tasksURL, either)
  assert.deepEqual(ids(tasks.students), ['a', 'c'])
  assert.deepEqual(ids(tasks.tasks), ['exam', 'lab', 'q2'])
  assert.deepEqual(tasks.activeTasks, tasks.tasks)
  assert.equal(tasks.unavailableTasks, 0)
  assert.deepEqual(read(tasksURL).task, link.task)
  const restored = write({ ...read(tasksURL), tab: 'grades' }, {}, tasksURL)
  assert.deepEqual(read(restored), link)
  assert.deepEqual(pairs(rows(view(restored, either))), ['a-lab', 'c-lab'])
  const drilldown = write({ ...read(tasksURL), tab: 'grades', task: 'exam' }, {}, tasksURL)
  assert.deepEqual(read(drilldown).student, ['a', 'c'])
  assert.deepEqual(pairs(rows(view(drilldown, either))), ['a-exam', 'c-exam'])
  assert.deepEqual(view('tasks=1&studentSet=deleted,missing').tasks, [])
})

test('all 32 status combinations use OR within each group and AND across groups', () => {
  const expected = [
    ['a-exam', 'Graded', 'Upcoming'],
    ['c-exam', 'Ungraded', 'Upcoming'],
    ['a-lab', 'Ungraded', 'Due today'],
    ['c-lab', 'Graded', 'Due today'],
    ['a-q2', 'Graded', 'Past due'],
    ['b-q2', 'Ungraded', 'Past due'],
    ['b-q1', 'Graded', 'Past due'],
  ]
  const labels = ['Graded', 'Ungraded', 'Upcoming', 'Due today', 'Past due']
  for (let mask = 0; mask < 32; mask++) {
    const statuses = labels.filter((_, i) => mask & (1 << i))
    const wanted = expected
      .filter(
        ([, mark, date]) =>
          (!(mask & 3) || statuses.includes(mark)) && (!(mask & 28) || statuses.includes(date)),
      )
      .map(([pair]) => pair)
      .sort()
    assert.deepEqual(pairs(rows(view('', either), '', statuses)), wanted, statuses.join(', '))
  }
  assert.deepEqual(readStatuses(['Due today', 'stale', 'Graded', 'Graded', false]), [
    'Graded',
    'Due today',
  ])
  for (const invalid of ['Graded', null, {}, undefined]) assert.deepEqual(readStatuses(invalid), [])
})

test('filtered grades preserve zero and exact percentages, resolve namesakes by email and match task type/title', () => {
  const selected = view('studentSet=a,b&taskSet=q1,q2,lab')
  const byEmail = rows(selected, '  B@EXAMPLE.TEST   ', ['Graded'])
  assert.deepEqual(pairs(byEmail), ['b-q1'])
  assert.equal(byEmail[0].value, 0)
  assert.equal(byEmail[0].g.points, 0)
  const byName = rows(selected, 'ari   fox', ['Graded'])
  assert.deepEqual(pairs(byName), ['a-q2', 'b-q1'])
  assert.equal(byName.find((row) => row.s.id === 'a').value, (20 / 30) * 100)
  const ungraded = rows(selected, 'QUIZ', ['Ungraded'])
  assert.deepEqual(pairs(ungraded), ['b-q2'])
  assert.equal(ungraded[0].value, null)
  assert.deepEqual(pairs(rows(selected, 'Chapter 1')), ['a-lab', 'b-q1'])
  assert.deepEqual(rows(selected, 'Chapter 1', ['Graded', 'Due today']), [])
  assert.notEqual(
    gradeKey({ studentId: 'a:b', taskId: 'c' }),
    gradeKey({ studentId: 'a', taskId: 'b:c' }),
  )
})

test('deadlines use local midnight across 23-hour and 25-hour days and include the exact cutoff in past due', () => {
  const old = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    for (const [start, next] of [
      ['2026-03-08T00:00:00-05:00', '2026-03-09T00:00:00-04:00'],
      ['2026-11-01T00:00:00-04:00', '2026-11-02T00:00:00-05:00'],
    ]) {
      const clock = Date.parse(start)
      assert.equal(deadline(clock - 1, clock), 'Past due')
      assert.equal(deadline(clock, clock), 'Past due')
      assert.equal(deadline(clock + 1, clock), 'Due today')
      assert.equal(deadline(Date.parse(next) - 1, clock), 'Due today')
      assert.equal(deadline(Date.parse(next), clock), 'Upcoming')
    }
  } finally {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  }
})

test('grade entry only offers students and tasks that can form a valid pair in this scope', () => {
  const choices = (query) => {
    const { students, activeTasks } = gradeScope(data, unrestricted, read(query))
    const valid = eligibleGradeChoices(students, activeTasks)
    return [ids(valid.students), ids(valid.tasks)]
  }
  assert.deepEqual(choices('studentSet=a,b&task=q1'), [['b'], ['q1']])
  assert.deepEqual(choices('studentSet=b,c&taskSet=lab,exam'), [['c'], ['exam', 'lab']])
  assert.deepEqual(choices('student=a&task=q1'), [[], []])
  assert.deepEqual(choices('student=b&task=lab&tasks=1'), [['b'], ['q2', 'q1']])
  assert.deepEqual(eligibleGradeChoices([], data.tasks), { students: [], tasks: [] })
  assert.deepEqual(eligibleGradeChoices(data.students, []), { students: [], tasks: [] })
})
