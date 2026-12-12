import { searchKey } from './student-identity.ts'
import { isAssigned, localInput, type Course, type Student, type Task } from './types.ts'

const deadlineFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

// Workspace updates replace the task array. Group once per snapshot so that
// rendering every option in a large picker doesn't rescan the whole course.
const groups = new WeakMap<readonly Task[], Map<string, Task[]>>()
const titleKey = (t: Task) => JSON.stringify([t.courseId, searchKey(t.title)])
function matchingTitles(task: Task, tasks: readonly Task[]) {
  let index = groups.get(tasks)
  if (!index) {
    index = new Map<string, Task[]>()
    for (const t of tasks) {
      const key = titleKey(t)
      if (!index.has(key)) index.set(key, [])
      index.get(key)!.push(t)
    }
    groups.set(tasks, index)
  }
  return index.get(titleKey(task)) ?? []
}

export function taskQualifier(task: Task, tasks: readonly Task[], prefix = ' · ') {
  return matchingTitles(task, tasks).length > 1 ? prefix + taskDescription(task, tasks) : ''
}

export function taskDescription(task: Task, tasks: readonly Task[] = []) {
  const deadline = deadlineFormat.format(new Date(task.due))
  const detail = deadline + ' · ' + task.maxPoints + (task.maxPoints === 1 ? ' pt' : ' pts')
  // Include a short, unique reference only when the visible details still coincide.
  const twins = matchingTitles(task, tasks).filter(
    (other) =>
      other.id !== task.id &&
      other.maxPoints === task.maxPoints &&
      deadlineFormat.format(new Date(other.due)) === deadline,
  )
  if (!twins.length) return detail
  let length = 6
  while (
    length < task.id.length &&
    twins.some((other) => other.id.slice(-length) === task.id.slice(-length))
  )
    length++
  return detail + ' · Ref ' + task.id.slice(-length)
}

export function taskMatches(task: Task, course: Course | undefined, query: string) {
  const haystack = [task.title, task.kind, course?.code, course?.name].join(' ')
  return searchKey(haystack).includes(searchKey(query))
}

// Date silently moves a nonexistent wall time into the following hour. Reject
// any changed minute. Keep the original instant, including seconds and offset,
// when a user edits a task without touching its displayed local deadline.
export function localDeadline(input: string, original?: string) {
  const parsed = new Date(input)
  if (!Number.isFinite(parsed.getTime()) || localInput(parsed) !== input) return null
  if (original && localInput(new Date(original)) === input) return original
  return parsed.toISOString()
}

export function taskScopeSummary(
  roster: readonly Student[],
  selected: readonly Student[],
  task: Task,
  original?: Task,
) {
  const visible = new Set(selected.map((s) => s.id))
  let total = 0
  let outside = 0
  let removed = 0
  for (const student of roster) {
    if (isAssigned(student, task)) {
      total++
      if (!visible.has(student.id)) outside++
    } else if (original && isAssigned(student, original)) {
      removed++
    }
  }
  return { total, outside, removed }
}
