import type { CourseSummary } from './course-list.ts'
import { averageGrade, gradePercent, rawMeanGrade } from './types.ts'

// courseSummary provides tasks in deadline order and only grades in the current scope.
export function recentResults({ tasks, grades }: CourseSummary, personal: boolean) {
  const byTask = new Map<string, typeof grades>()
  for (const grade of grades) {
    const marks = byTask.get(grade.taskId)
    if (marks) marks.push(grade)
    else byTask.set(grade.taskId, [grade])
  }
  return tasks
    .filter((task) => byTask.has(task.id))
    .slice(-6)
    .map((task) => {
      const marks = byTask.get(task.id)!
      const scores = marks.map((mark) => mark.pct)
      // Individual labels can contain < or >. Keep bar widths numeric and unrounded.
      const value = personal ? gradePercent(marks[0], task) : averageGrade(scores)
      return { task, value, width: rawMeanGrade(scores)! }
    })
}
