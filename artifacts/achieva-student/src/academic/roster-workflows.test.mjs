import assert from 'node:assert/strict'
import test from 'node:test'
import { unrestricted } from './course-scope.ts'
import { activeWorkspace } from './course-records.ts'
import { awaitingGrade, gradeKey, gradeRows, gradeScope } from './grade-filters.ts'
import { readGradeLink } from './gradebook-link.ts'
import { hiddenByFilters, rosterRows, studentGradeScope } from './roster.ts'

const now = Date.parse('2026-12-01T17:00:00Z')
const cs = { ids: ['cs'], match: 'any' }
const both = { ids: ['cs', 'bio'], match: 'all' }
const person = {
  id: 'learner',
  name: 'New Learner',
  email: 'new@example.org',
  year: 'Year 1',
  courseIds: ['cs', 'bio', 'math', 'econ'],
}

function fixture() {
  const courses = person.courseIds.map((id) => ({ id, code: id.toUpperCase(), name: id }))
  const tasks = courses.flatMap(({ id }) =>
    Array.from({ length: 16 }, (_, i) => ({
      id: id + '-' + i,
      courseId: id,
      kind: 'Quiz',
      title: 'Quiz ' + i,
      due: new Date(now + i * 86400000).toISOString(),
      maxPoints: 100,
    })),
  )
  const students = [person, { ...person, id: 'other', name: 'Other Student' }]
  const grades = students.flatMap(({ id }) =>
    tasks.map(({ id: taskId }) => ({ studentId: id, taskId, points: 80 })),
  )
  return { courses, tasks, students, grades, completed: {}, plans: [], reminders: [] }
}

function gradebook(data, scope, statuses = [], student = person) {
  const link = readGradeLink(new URLSearchParams({ student: student.id }))
  const { students, activeTasks } = gradeScope(data, scope, link)
  const marks = new Map(data.grades.map((g) => [gradeKey(g), g]))
  return gradeRows(students, activeTasks, marks, '', statuses, now)
}

test('marking a task complete keeps it ungraded until the instructor posts a score', () => {
  const data = fixture()
  const taskId = 'cs-0'
  const isMark = (g) => g.studentId === person.id && g.taskId === taskId
  data.grades = data.grades.filter((g) => !isMark(g))
  const flag = () => awaitingGrade(data, person.id, taskId, data.grades.find(isMark))
  assert.equal(flag(), false)
  data.completed[person.id] = [taskId]
  assert.equal(flag(), true)
  assert.equal(awaitingGrade(data, 'other', taskId), false)
  assert.equal(awaitingGrade(data, person.id, 'cs-1'), false)
  const open = gradebook(data, cs, ['Ungraded'])
  assert.deepEqual(
    open.map(({ t, value }) => [t.id, value]),
    [[taskId, null]],
  )
  assert.equal(studentGradeScope(data, person, cs).count, 15)
  data.grades.push({ studentId: person.id, taskId, points: 0 })
  assert.equal(flag(), false)
  assert.equal(gradebook(data, cs, ['Ungraded']).length, 0)
  assert.equal(gradebook(data, cs, ['Graded']).find(({ t }) => t.id === taskId).value, 0)
  assert.equal(studentGradeScope(data, person, cs).count, 16)
  data.grades.pop()
  assert.equal(flag(), true)
  data.completed[person.id] = []
  assert.equal(flag(), false)
  assert.equal(gradebook(data, cs, ['Ungraded']).length, 1)
})

test('the summary discloses exactly the grades that View grades opens in each scope', () => {
  const data = fixture()
  for (const [scope, expected] of [
    [unrestricted, 64],
    [cs, 16],
    [both, 32],
  ]) {
    const summary = studentGradeScope(data, person, scope)
    assert.equal(summary.total, 64)
    assert.equal(summary.count, expected)
    assert.equal(summary.count, gradebook(data, scope, ['Graded']).length)
    assert.deepEqual(
      summary.selected.map((c) => c.id),
      scope.ids.length ? scope.ids : person.courseIds,
    )
    const row = rosterRows(data, [], scope, '', []).find((r) => r.s.id === person.id)
    assert.equal(row.values.length, expected)
  }
})

test('the summary excludes archived, unassigned, pre-enrollment and ungraded tasks', () => {
  const original = fixture()
  original.courses.find((c) => c.id === 'econ').archived = true
  const later = {
    ...person,
    courseIds: ['cs', 'bio', 'econ'],
    enrolledAt: { cs: original.tasks[8].due },
  }
  original.students[0] = later
  original.grades = original.grades.filter((g) => g.taskId !== 'cs-9' || g.studentId !== person.id)
  const data = activeWorkspace(original)
  const summary = studentGradeScope(data, later, cs)
  assert.equal(summary.total, 23)
  assert.equal(summary.count, 7)
  assert.equal(summary.count, gradebook(data, cs, ['Graded'], later).length)
  assert.equal(summary.total, gradebook(data, unrestricted, ['Graded'], later).length)
})

test('the save warning uses the same Any, All and search rules as the visible roster', () => {
  const single = { ...person, courseIds: ['cs'] }
  const data = { ...fixture(), students: [single] }
  const any = { ...both, match: 'any' }
  const bio = { ids: ['bio'], match: 'any' }
  for (const [scope, search, expected] of [
    [both, '', 'the “All” course filter'],
    [both, 'someone', 'the “All” course filter and the current search'],
    [bio, '', 'the course filter'],
    [any, 'someone', 'the current search'],
    [any, '  NEW  ', ''],
    [cs, 'new@example.org', ''],
    [unrestricted, '', ''],
  ]) {
    assert.equal(hiddenByFilters(single, scope, search), expected)
    assert.equal(rosterRows(data, [], scope, search, []).length, expected ? 0 : 1)
  }
  assert.equal(hiddenByFilters(person, both, ''), '')
})
