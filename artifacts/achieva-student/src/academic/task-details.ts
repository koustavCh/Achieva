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
  return task.displayRef || matchingTitles(task, tasks).length > 1
    ? prefix + taskDescription(task, tasks)
    : ''
}

export function taskDeadline(task: Task) {
  return deadlineFormat.format(new Date(task.due))
}

export function taskDescription(task: Task, tasks: readonly Task[] = []) {
  const deadline = taskDeadline(task)
  const detail = deadline + ' · ' + task.maxPoints + (task.maxPoints === 1 ? ' pt' : ' pts')
  return detail + taskReference(task, tasks)
}

// Use the same reference in the browser and Worker, even in different time zones.
function deriveReference(task: Task, tasks: readonly Task[]) {
  // Equal minutes can also display identically when a clock turns back.
  // Cover half-hour through two-hour changes independent of the viewer's zone.
  const minute = Math.floor(Date.parse(task.due) / 60000)
  const twins = matchingTitles(task, tasks).filter((other) => {
    if (other.id === task.id || other.maxPoints !== task.maxPoints) return false
    const gap = Math.abs(Math.floor(Date.parse(other.due) / 60000) - minute)
    return gap <= 120 && gap % 30 === 0
  })
  if (!twins.length) return ''
  let length = 6
  while (
    length < task.id.length &&
    twins.some((other) => other.id.slice(-length) === task.id.slice(-length))
  )
    length++
  return task.id.slice(-length)
}

// A learner who joined late can see just one of two otherwise identical tasks.
// Keep the same public suffix as Gradebook and mail, using only the visible
// task's own ID. Never project a hidden task, its ID or a count of other tasks.
export function studentTaskLabel(task: Task, all: readonly Task[], visible: readonly Task[]): Task {
  if (matchingTitles(task, all).length === matchingTitles(task, visible).length) return task
  const displayRef = deriveReference(task, all)
  return displayRef && displayRef !== deriveReference(task, visible)
    ? { ...task, displayRef }
    : task
}

function referenceCode(task: Task, tasks: readonly Task[]) {
  return task.displayRef ?? deriveReference(task, tasks)
}

function taskReference(task: Task, tasks: readonly Task[]) {
  const code = referenceCode(task, tasks)
  return code ? ' · Ref ' + code : ''
}

// Only the complete, visible reference is searchable. Reject unrelated queries
// before resolving duplicates, using the same snapshot as the display label.
export function matchesTaskReference(task: Task, tasks: readonly Task[], needle: string) {
  const code = needle.startsWith('ref ') ? needle.slice(4) : needle
  if (!code || !task.id.toLowerCase().endsWith(code)) return false
  return referenceCode(task, tasks).toLowerCase() === code
}

export function reminderDetail(task: Task, tasks: readonly Task[]) {
  if (!task.displayRef && matchingTitles(task, tasks).length < 2) return ''
  return (
    ' · ' + task.maxPoints + (task.maxPoints === 1 ? ' pt' : ' pts') + taskReference(task, tasks)
  )
}

export function taskMatches(
  task: Task,
  course: Course | undefined,
  query: string,
  tasks: readonly Task[] = [],
) {
  const needle = searchKey(query)
  if (!needle) return true
  const haystack = [task.title, task.kind, course?.code, course?.name].join(' ')
  return searchKey(haystack).includes(needle) || matchesTaskReference(task, tasks, needle)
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
