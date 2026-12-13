import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gradeStudents, readGradeLink, readStudentLink, writeGradeLink } from './gradebook-link.ts'

const roster = [{ id: 's:1' }, { id: 's:2' }]
const read = (value) => readGradeLink(new URLSearchParams(value))
const save = (value, link) => writeGradeLink(new URLSearchParams(value), link)

test('a nested grade link survives reload and history restoration without reopening a dialog', () => {
  const initial = '?student=s%3A1&task=q1&focusCourse=algo&grade=1&context=detail'
  const entry = read(initial)
  const restored = save(initial, entry)
  assert.deepEqual(read(restored), entry)
  assert.deepEqual(gradeStudents(roster, read(restored).student), [roster[0]])
  assert.equal(new URLSearchParams(restored).has('grade'), false)
  assert.equal(new URLSearchParams(restored).get('context'), 'detail')
})

test('a missing, malformed, deleted or filtered-out student never expands to the roster', () => {
  for (const value of ['student=', 'student=missing', 'student=s%3A1&student=s%3A2', 'student=%']) {
    const entry = read(value)
    assert.deepEqual(gradeStudents(roster, entry.student), [])
    assert.deepEqual(gradeStudents(roster, read(save(value, entry)).student), [])
  }
  const entry = read('student=s%3A1&grade=1')
  assert.deepEqual(gradeStudents([roster[1]], entry.student), [])
})

test('task drilldown and clearing a task retain the student until explicitly cleared', () => {
  const initial = read('student=s%3A2&task=t1')
  const tasks = save('', { ...initial, task: null, tab: 'tasks' })
  assert.equal(read(tasks).tab, 'tasks')
  assert.deepEqual(gradeStudents(roster, read(tasks).student), [roster[1]])
  const next = save(tasks, { ...read(tasks), task: 't2', tab: 'grades' })
  assert.equal(read(next).task, 't2')
  assert.equal(read(next).student, 's:2')
  const cleared = save(next, { ...read(next), student: null, task: null })
  assert.equal(cleared, '')
  assert.deepEqual(gradeStudents(roster, read(cleared).student), roster)
})

test('roster links require one unambiguous existing student before opening a profile', () => {
  const profile = (value) => readStudentLink(new URLSearchParams(value), roster)
  for (const query of [
    'student=',
    'student=removed',
    'student=s:1&student=s:2',
    'student=s:1&student=s:1',
    'studentSet=s:1,s:2',
    'student=s:1&studentSet=s:1,s:2',
    'new=1&student=s:1',
  ])
    assert.equal(profile(query), null, query)
  assert.equal(profile(''), undefined)
  assert.equal(profile('new=1'), undefined)
  assert.equal(profile('student=s%3A2'), roster[1])
})
