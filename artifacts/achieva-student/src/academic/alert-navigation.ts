import type { Profile } from './types.ts'

export const alertFilters = ['All', 'Unread', 'Scheduled', 'Read'] as const
export type AlertFilter = (typeof alertFilters)[number]

// Store only the status and its owner on this navigation entry. A different
// sign-in or a switch to another learner starts with an independent inbox.
export function alertVisit(profile: Profile, studentId: string, filter: AlertFilter) {
  return { role: profile.role, expiresAt: profile.expiresAt, studentId, filter }
}

export function restoredFilter(entry: unknown, profile: Profile, studentId: string): AlertFilter {
  const visit = entry as Partial<ReturnType<typeof alertVisit>> | undefined
  return visit &&
    profile &&
    visit.role === profile.role &&
    visit.expiresAt === profile.expiresAt &&
    visit.studentId === studentId &&
    visit.filter &&
    alertFilters.includes(visit.filter)
    ? visit.filter
    : 'All'
}

export function studentBell(count: number) {
  return {
    label: 'Student alerts, ' + count + ' unread',
    mode: count ? ('alerts-unread' as const) : ('alerts-all' as const),
  }
}

export function markScope(count: number, selected: boolean, hidden: boolean) {
  if (!count) return 'No unread alerts in this view.'
  const where = selected ? 'the selected courses' : 'all courses'
  return (
    'Marks ' +
    count +
    ' unread ' +
    (count === 1 ? 'alert' : 'alerts') +
    ' across ' +
    where +
    ' and personal reminders.' +
    (hidden ? ' Switch to Unread to review them first.' : '')
  )
}
