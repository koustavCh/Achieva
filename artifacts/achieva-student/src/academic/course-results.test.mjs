import test from 'node:test'
import assert from 'node:assert/strict'
import { courseSummary } from './course-list.ts'
import { recentResults } from './course-results.ts'
import { unrestricted } from './course-scope.ts'
import { gradePercent } from './types.ts'

const course = { id: 'a' }
const students = ['A', 'B'].map((id) => ({ id, courseIds: [course.id] }))
const tasks = Array.from({ length: 8 }, (_, i) => ({
  courseId: course.id,
  id: String(i),
  title: 'Quiz ' + i,
  due: new Date(2026, 10, 1 + i).toISOString(),
  maxPoints: 100,
}))
const grades = [42, 0, 69.99, 70, 70.01, 80.04, 100].map((points, i) => ({
  studentId: 'A',
  taskId: tasks[i].id,
  points,
}))
const data = {
  tasks: [...tasks].reverse(),
  grades: [{ studentId: 'B', taskId: tasks[2].id, points: 90 }, ...grades],
  students,
  completed: {},
}

test('student chart preserves the task row cutoff and draws numeric widths for the last six results', () => {
  const summary = courseSummary(data, course, unrestricted, students[0])
  const results = recentResults(summary, true)
  assert.deepEqual(
    results.map((r) => r.task.id),
    ['1', '2', '3', '4', '5', '6'],
  )
  assert.deepEqual(
    results.map((r) => r.value),
    ['0%', '<70%', '70%', '>70%', '80%', '100%'],
  )
  for (const { task, value, width } of results) {
    const mark = grades.find((g) => g.taskId === task.id)
    assert.equal(value, gradePercent(mark, task))
    assert.ok(Math.abs(width - mark.points) < 1e-12)
  }
})

test('instructor chart still uses the section mean, excluding ungraded work', () => {
  const summary = courseSummary(data, course, unrestricted)
  const results = recentResults(summary, false)
  assert.equal(results[1].value, '80.0%')
  assert.ok(Math.abs(results[1].width - 79.995) < 1e-12)
  assert.deepEqual(recentResults({ ...summary, grades: [] }, false), [])
})
