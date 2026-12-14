import test from 'node:test'
import assert from 'node:assert/strict'
import { signalTaskLabels } from './signal-task-labels.ts'
import { taskDescription } from './task-details.ts'
import { dateLabel } from './types.ts'
import { searchTask, searchResults } from './workspace-navigation.ts'

const course = { id: 'bio', code: 'BIO 115', section: '01' }
const quiz = {
  id: 'quiz-a123456',
  courseId: 'bio',
  title: 'Cell signaling quiz',
  kind: 'Quiz',
  due: '2026-12-14T14:00:00Z',
  maxPoints: 20,
}

test('unique titles retain the short date and familiar Details label', () => {
  const label = signalTaskLabels([quiz], [course])
  assert.deepEqual(label(quiz), { course: course.code, due: dateLabel(quiz.due), qualifier: '' })
})

test('identical titles and due dates use the full Gradebook description in all signal views', () => {
  const second = { ...quiz, id: 'quiz-b123456', title: 'CELL   SIGNALING QUIZ' }
  const third = { ...quiz, id: 'quiz-3', maxPoints: 70 }
  const fourth = { ...third, id: 'quiz-4', due: '2027-12-14T14:00:00Z' }
  const tasks = [quiz, second, third, fourth]
  const label = signalTaskLabels(tasks, [course])
  assert.equal(new Set(tasks.map((t) => label(t).qualifier)).size, tasks.length)
  for (const task of tasks) {
    const description = taskDescription(task, tasks)
    assert.equal(label(task).due, description)
    assert.equal(label(task).qualifier, ' · BIO 115 · ' + description)
  }
  assert.match(label(quiz).due, /20 pts · Ref a123456$/)
  assert.match(label(third).due, /2026.*70 pts$/)
  assert.match(label(fourth).due, /2027.*70 pts$/)
})

test('course and section distinguish the same task title across classes', () => {
  const courses = [
    course,
    { ...course, id: 'bio2', section: '02' },
    { ...course, id: 'chem', code: 'CHEM 101' },
  ]
  const tasks = courses.map((c) => ({ ...quiz, id: 'quiz-' + c.id, courseId: c.id }))
  const label = signalTaskLabels(tasks, courses)
  assert.deepEqual(
    tasks.map((t) => label(t).qualifier),
    [' · BIO 115 · Section 01', ' · BIO 115 · Section 02', ' · CHEM 101'],
  )
  for (const task of tasks) assert.equal(label(task).due, dateLabel(task.due))
})

test('risk labels include years and support local date, course and title searches', () => {
  const earlier = { ...quiz, id: 'other', title: 'Cell transport', due: '2025-12-14T14:00:00Z' }
  const tasks = [quiz, earlier]
  const label = signalTaskLabels(tasks, [course], true)
  assert.match(label(quiz).due, /2026/)
  assert.match(label(earlier).due, /2025/)
  const rows = tasks.map((t) => searchTask(t, tasks, course.code))
  for (const query of [label(quiz).due, '2026-12-14', 'BIO 2026 signaling']) {
    assert.deepEqual(searchResults(rows, query, 10).shown, [rows[0]])
  }
  assert.equal(searchResults(rows, 'Dec 1', 10).total, 0)
  assert.equal(searchResults(rows, 'Dec 14', 10).total, 2)
})
