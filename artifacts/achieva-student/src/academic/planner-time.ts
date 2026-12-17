import { localInput, type Plan, type Reminder } from './types.ts'
import { searchKey } from './student-identity.ts'

export function suggestedStart(selected?: Date, now = new Date()) {
  if (selected && localDay(selected) !== localDay(now)) {
    const start = new Date(selected)
    start.setHours(10, 0, 0, 0)
    return start
  }
  const quarter = 15 * 60_000
  return new Date(Math.ceil((+now + 2 * quarter) / quarter) * quarter)
}

// Recover the other occurrence of a repeated local minute. Use the actual
// offset change (which can be half an hour) and preserve any saved seconds.
export function repeatedTimes(at: Date) {
  if (!Number.isFinite(+at)) return []
  for (const delta of [-86_400_000, 86_400_000]) {
    const offset = new Date(+at + delta).getTimezoneOffset() - at.getTimezoneOffset()
    if (!offset) continue
    const other = new Date(+at + offset * 60_000)
    if (localInput(other) === localInput(at)) return offset > 0 ? [at, other] : [other, at]
  }
  return []
}

// Keep each session's own occurrence of a repeated hour when shifting its
// minutes. An offset from another day must never determine the choice.
export function retainLocalOccurrence(at: Date, previous: Date) {
  const offset = previous.getTimezoneOffset()
  if (
    !Number.isFinite(offset) ||
    at.getTimezoneOffset() === offset ||
    localDay(at) !== localDay(previous)
  )
    return at
  return repeatedTimes(at).find((t) => t.getTimezoneOffset() === offset) ?? at
}

// The native datetime picker omits the UTC offset and seconds. Preserve the
// original instant on unrelated edits, including the repeated hour in autumn.
export function editorTime(input: string, saved?: string) {
  if (saved && localInput(new Date(saved)) === input) return new Date(saved)
  const at = new Date(input)
  if (!Number.isFinite(+at) || localInput(at) !== input) return new Date(NaN)
  return saved ? retainLocalOccurrence(at, new Date(saved)) : at
}

export function deadlineWarning(start: number, minutes: number, due: number) {
  if (start > due) return 'This is after the deadline.'
  if (start === due)
    return minutes === 0
      ? 'This alert is set for the deadline.'
      : 'This session starts at the deadline.'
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

// Derive references before applying view filters, so filtering or finishing one
// occurrence never changes which record a repeated title identifies.
export function timeReferences(items: (Plan | Reminder)[], described?: (id: string) => boolean) {
  const slots = new Map<string, string[]>()
  for (const item of items) {
    const when = 'start' in item ? item.start : item.at
    const slot = JSON.stringify([
      searchKey(item.title),
      item.courseId,
      // Alerts can share a display name even when their task links differ.
      'start' in item || (item.taskId && described?.(item.taskId)) ? item.taskId : undefined,
      Math.floor(Date.parse(when) / 60000),
    ])
    if (!slots.has(slot)) slots.set(slot, [])
    slots.get(slot)!.push(item.id)
  }
  const refs = new Map<string, string>()
  for (const ids of slots.values()) {
    if (ids.length < 2) continue
    for (const id of ids) {
      let length = 6
      while (
        length < id.length &&
        ids.some((other) => other !== id && other.slice(-length) === id.slice(-length))
      )
        length++
      refs.set(id, ' · Ref ' + id.slice(-length))
    }
  }
  return refs
}

export function sessionDetails(plans: Plan[], courses: Map<string, string>) {
  const counts = new Map<string, number>()
  const refs = timeReferences(plans)
  for (const p of plans) {
    const title = searchKey(p.title)
    counts.set(title, (counts.get(title) ?? 0) + 1)
  }
  return (plan: Plan, force = false, includeCourse = true) => {
    if (!force && counts.get(searchKey(plan.title)) === 1) return ''
    return (
      (includeCourse ? (courses.get(plan.courseId) ?? plan.courseId) + ' · ' : '') +
      sessionWhen(plan.start) +
      ' · ' +
      plan.minutes +
      ' min' +
      (refs.get(plan.id) ?? '')
    )
  }
}

export const localDay = (date: Date) => localInput(date).slice(0, 10)

// Match the seven calendar dates shown in both views. In some time zones a
// Monday starts at 01:00, so adding seven days to its first instant is unsafe.
export function studyWeek(day: Date) {
  const offset = (day.getDay() + 6) % 7
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(day)
    date.setHours(12, 0, 0, 0)
    date.setDate(day.getDate() - offset + i)
    return date
  })
  const dates = new Set(days.map(localDay))
  return { days, contains: (start: Date) => dates.has(localDay(start)) }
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
