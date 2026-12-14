const hour = 3_600_000
export const deadlineOptions = {
  all: 'All deadlines',
  overdue: 'Past due',
  today: 'Due today',
  '24h': 'Next 24 hours',
  '48h': 'Next 48 hours',
  '7d': 'Next 7 days',
  later: 'Beyond 7 days',
} as const
export type Deadline = keyof typeof deadlineOptions

export function readDeadline(value: unknown): Deadline {
  return typeof value === 'string' && Object.hasOwn(deadlineOptions, value)
    ? (value as Deadline)
    : 'all'
}

// A rolling window measures elapsed time. Calendar-day filtering uses the
// viewer's next local midnight, including on 23- and 25-hour days.
export function urgencyRank(due: number, open: boolean, now: number) {
  if (!open) return 5
  const left = due - now
  if (left <= 0) return 0
  if (left <= 24 * hour) return 1
  if (left <= 48 * hour) return 2
  if (left <= 168 * hour) return 3
  return 4
}

export function matchesDeadline(due: number, open: boolean, now: number, filter: Deadline) {
  if (filter === 'all') return true
  if (!open) return false
  const rank = urgencyRank(due, true, now)
  if (filter === 'overdue') return rank === 0
  if (rank === 0) return false
  if (filter === 'today') return due < new Date(now).setHours(24, 0, 0, 0)
  if (filter === '24h') return rank === 1
  if (filter === '48h') return rank <= 2
  if (filter === '7d') return rank <= 3
  return rank === 4
}

export const urgencyLabels = [
  'Past due',
  'Due within 24h',
  'Due within 48h',
  'Due within 7 days',
  'Beyond 7 days',
]
