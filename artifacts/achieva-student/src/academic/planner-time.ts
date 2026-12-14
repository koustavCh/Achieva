import { localInput, type Plan } from './types.ts'
import { searchKey } from './student-identity.ts'

// The native datetime picker omits the UTC offset and seconds. Preserve the
// original instant on unrelated edits, including the repeated hour in autumn.
export function editorTime(input: string, saved?: string) {
  if (saved && localInput(new Date(saved)) === input) return new Date(saved)
  const at = new Date(input)
  return Number.isFinite(+at) && localInput(at) === input ? at : new Date(NaN)
}

export function deadlineWarning(start: number, minutes: number, due: number) {
  if (start > due) return 'This is after the deadline.'
  if (start === due) return 'This session starts at the deadline.'
  if (start + minutes * 60000 > due) return 'This session ends after the deadline.'
  return ''
}

export function sessionWhen(iso: string) {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

// Use the entire learner's list so filtering the calendar cannot remove a
// reference. Add a short unique suffix when two sessions share a time slot.
export function sessionDetails(plans: Plan[], courses: Map<string, string>) {
  const counts = new Map<string, number>()
  const slots = new Map<string, string[]>()
  function slot(p: Plan) {
    return JSON.stringify([
      searchKey(p.title),
      p.courseId,
      p.taskId,
      Math.floor(Date.parse(p.start) / 60000),
    ])
  }
  for (const p of plans) {
    const title = searchKey(p.title)
    counts.set(title, (counts.get(title) ?? 0) + 1)
    const key = slot(p)
    if (!slots.has(key)) slots.set(key, [])
    slots.get(key)!.push(p.id)
  }
  return (plan: Plan, force = false) => {
    if (!force && counts.get(searchKey(plan.title)) === 1) return ''
    const ids = slots.get(slot(plan)) ?? []
    let length = 6
    while (
      length < plan.id.length &&
      ids.some((id) => id !== plan.id && id.slice(-length) === plan.id.slice(-length))
    )
      length++
    return (
      (courses.get(plan.courseId) ?? plan.courseId) +
      ' · ' +
      sessionWhen(plan.start) +
      ' · ' +
      plan.minutes +
      ' min' +
      (ids.length > 1 ? ' · Ref ' + plan.id.slice(-length) : '')
    )
  }
}

export function plannerDate(query: string) {
  const value = new URLSearchParams(query).get('date')
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return
  const day = new Date(value + 'T12:00')
  if (Number.isFinite(+day) && localInput(day).startsWith(value)) return day
  return undefined
}
export function plannerPath(view: string, day: Date) {
  const params = new URLSearchParams()
  if (view !== 'week') params.set('view', view)
  params.set('date', localInput(day).slice(0, 10))
  return '/planner?' + params.toString()
}

export function calendarView(query: string) {
  const view = new URLSearchParams(query).get('view')
  return view === 'day' || view === 'month' || view === 'all' ? view : 'week'
}
export function moveCalendar(mode: string, day: Date, direction: number) {
  if (mode === 'month') {
    const year = day.getFullYear(),
      month = day.getMonth() + direction
    const last = new Date(year, month + 1, 0).getDate()
    return new Date(year, month, Math.min(day.getDate(), last), 12)
  }
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + (mode === 'day' ? 1 : 7) * direction,
    12,
  )
}
// Lay out whole Monday–Sunday weeks, including adjacent month dates.
export function monthDays(day: Date) {
  const y = day.getFullYear(),
    m = day.getMonth()
  const first = new Date(y, m, 1, 12)
  const offset = (first.getDay() + 6) % 7
  const span = Math.ceil((offset + new Date(y, m + 1, 0).getDate()) / 7) * 7
  return Array.from({ length: span }, (_, i) => new Date(y, m, i + 1 - offset, 12))
}
