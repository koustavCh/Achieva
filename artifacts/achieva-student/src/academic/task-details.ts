import { editorTime, localDay, repeatedTimes, sessionWhen } from './planner-time.ts'
import { searchKey } from './student-identity.ts'
import { isAssigned, type Course, type Student, type Task } from './types.ts'

const deadlineFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

// Read once per render for memoized lists. A device zone change can affect
// future deadlines even when both zones have the same offset today.
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')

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
  // A formatter with an implicit time zone keeps the zone it was created in.
  // Reuse one UTC formatter for the local clock digits, using the current
  // device's offset at this deadline (including daylight saving transitions).
  const at = new Date(task.due)
  // Two valid deadlines can have the same local minute when the clock turns back.
  if (repeatedTimes(at).length) return sessionWhen(task.due)
  return deadlineFormat.format(+at - at.getTimezoneOffset() * 60_000)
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

// Follow the most recent occurrence choice while editing minutes. Recover
// saved seconds and the original timestamp when returning to that exact minute.
export function localDeadline(input: string, original?: string, prior = original) {
  // If the last edit was on a different date it carries no occurrence choice.
  const saved = [prior, original].find(
    (iso) => iso && Number.isFinite(Date.parse(iso)) && localDay(new Date(iso)) === input.slice(0, 10),
  )
  const parsed = editorTime(input, saved)
  if (!Number.isFinite(+parsed)) return null
  if (original && Math.floor(Date.parse(original) / 60000) === Math.floor(+parsed / 60000))
    return original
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
