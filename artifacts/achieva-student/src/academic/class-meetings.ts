import { sampleEvents } from '../sample-data.ts'
import { localInput, type ClassMeeting, type Course } from './types.ts'

export const meetingDays = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]

// Only untouched sample course IDs fall back to the demo timetable.
// A saved empty array means that the instructor removed all meetings.
export function meetingsForCourse(course: Course): ClassMeeting[] {
  return (
    course.meetings ??
    sampleEvents
      .filter((m) => m.courseId === course.id && m.kind !== 'Student advising')
      .map(({ day, start, end, kind }) => ({ day, start, end, kind }))
  )
}

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
function validDay(day: string) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const d = new Date(day)
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === day
}

// Use calendar days in UTC only to compare two date-only ranges. The actual
// clock times are local to the calendar when a meeting is displayed.
function hasOccurrence(day: number, from?: string, until?: string) {
  if (!from || !until) return true
  const first = new Date(from)
  const offset = (day + 8 - first.getUTCDay()) % 7
  return +first + offset * 86400000 <= Date.parse(until)
}

export function meetingProblem(meetings?: ClassMeeting[]): string {
  if (meetings === undefined) return ''
  if (!Array.isArray(meetings)) return 'Check the class schedule.'
  const keys = new Set(['day', 'kind', 'start', 'end', 'from', 'until'])
  for (const [i, m] of meetings.entries()) {
    const prefix = 'Meeting ' + (i + 1) + ' · '
    if (
      !m ||
      typeof m !== 'object' ||
      Object.keys(m).some((k) => !keys.has(k)) ||
      !Number.isInteger(m.day) ||
      m.day < 0 ||
      m.day > 6
    )
      return prefix + 'Choose a weekday.'
    if (
      typeof m.kind !== 'string' ||
      !m.kind.trim() ||
      m.kind.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(m.kind)
    )
      return prefix + 'Enter a meeting name of up to 80 characters.'
    if (
      typeof m.start !== 'string' ||
      typeof m.end !== 'string' ||
      !clock.test(m.start) ||
      !clock.test(m.end) ||
      m.start >= m.end
    )
      return prefix + 'The end time must follow the start time on the same day.'
    if (
      (m.from !== undefined && !validDay(m.from)) ||
      (m.until !== undefined && !validDay(m.until)) ||
      !hasOccurrence(m.day, m.from, m.until)
    )
      return prefix + 'Choose a valid date range that includes a ' + meetingDays[m.day] + '.'
    for (let j = 0; j < i; j++) {
      const other = meetings[j]
      if (m.day !== other.day || m.end <= other.start || m.start >= other.end) continue
      const from = (m.from ?? '') > (other.from ?? '') ? m.from : other.from
      const until = (m.until ?? 'z') < (other.until ?? 'z') ? m.until : other.until
      if (hasOccurrence(m.day, from, until))
        return 'Meetings ' + (j + 1) + ' and ' + (i + 1) + ' overlap on ' + meetingDays[m.day] + '.'
    }
  }
  return ''
}

// The Worker validates the calendar alone. Only the browser knows which
// local times its clock skips. Check actual weekdays, not every day in a range.
export function localMeetingProblem(meetings: ClassMeeting[] = []) {
  const today = Date.parse(localInput(new Date()).slice(0, 10))
  const week = 7 * 86400000
  // Keep the save check bounded even for open-ended or centuries-long schedules.
  // Every occurrence is also checked when displayed, in the viewer's own zone.
  const horizon = 106 * week
  for (const [i, m] of meetings.entries()) {
    const end = Date.parse(m.until ?? '9999-12-31')
    const first = m.from
      ? Date.parse(m.from)
      : end < today
        ? Math.max(Date.parse('0000-01-01'), end - horizon)
        : today
    const offset = (m.day + 8 - new Date(first).getUTCDay()) % 7
    const last = Math.min(end, first + horizon)
    for (let at = first + offset * 86400000; at <= last; at += week) {
      const stamp = new Date(at).toISOString().slice(0, 10)
      for (const time of [m.start, m.end]) {
        const local = stamp + 'T' + time
        if (localInput(new Date(local)) !== local)
          return (
            'Meeting ' +
            (i + 1) +
            ' · Local clocks skip ' +
            time +
            ' on ' +
            stamp +
            '. Choose another time or adjust the dates.'
          )
      }
    }
  }
  return ''
}

// An existing meeting can be valid in the instructor's time zone but fall
// in a clock gap for a student. Keep the real part of the interval visible.
// If both endpoints are skipped, flag the first available slot for review.
function localEndpoint(value: string) {
  let at = Date.parse(value)
  const skipped = localInput(new Date(at)) !== value
  if (skipped) {
    while (localInput(new Date(at - 60000)) > value) at -= 60000
  }
  return { at, skipped }
}

export function meetingsForDay(courses: Course[], date: Date) {
  const day = (date.getDay() + 6) % 7
  const stamp = localInput(date).slice(0, 10)
  return courses.flatMap((c) => {
    if (c.archived) return []
    return meetingsForCourse(c).flatMap((m, i) => {
      if (m.day !== day || (m.from && stamp < m.from) || (m.until && stamp > m.until)) return []
      const begin = stamp + 'T' + m.start
      const end = stamp + 'T' + m.end
      const first = localEndpoint(begin)
      const last = localEndpoint(end)
      const start = first.at
      const finish =
        last.at > start ? last.at : start + (Date.parse(end + 'Z') - Date.parse(begin + 'Z'))
      const warning = first.skipped || last.skipped ? ' · Clock change, confirm class time' : ''
      return [
        {
          key: c.id + '-' + i + '-' + stamp,
          start,
          finish,
          title: c.code + ' · ' + m.kind + warning,
          room: c.room?.trim() || sampleEvents.find((e) => e.courseId === c.id)?.room || '',
        },
      ]
    })
  })
}
