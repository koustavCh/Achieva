import { urgencyRank } from './signal-deadline.ts'
import type { Course, Risk, Student, Task } from './types.ts'

export const signalFields = {
  risk: ['Risk probability', 'Lowest first', 'Highest first'],
  due: ['Due date', 'Earliest first', 'Latest first'],
  student: ['Student name', 'A–Z', 'Z–A'],
  course: ['Course code', 'A–Z', 'Z–A'],
  kind: ['Task type', 'A–Z', 'Z–A'],
  title: ['Task title', 'A–Z', 'Z–A'],
  status: ['Task status', 'A–Z', 'Z–A'],
} as const
export type SignalField = keyof typeof signalFields
export type SignalLevel = { field: SignalField; direction: 'asc' | 'desc' }
export function signalFieldKeys(personal: boolean) {
  return (Object.keys(signalFields) as SignalField[]).filter((k) => !personal || k !== 'student')
}

export const signalPresets = {
  'Highest risk': { field: 'risk', direction: 'desc' },
  'Due date': { field: 'due', direction: 'asc' },
  'Lowest risk': { field: 'risk', direction: 'asc' },
  'Latest due': { field: 'due', direction: 'desc' },
} as const
export type SignalOrder = keyof typeof signalPresets | 'Deadline urgency' | SignalLevel[]

export function parseSignalOrder(input: unknown, personal = false): SignalOrder {
  if (personal && input === 'Deadline urgency') return input
  if (typeof input === 'string' && Object.hasOwn(signalPresets, input))
    return input as keyof typeof signalPresets
  const fields = signalFieldKeys(personal)
  if (!Array.isArray(input) || !input.length || input.length > fields.length) return 'Highest risk'
  const levels: SignalLevel[] = []
  for (const entry of input) {
    if (
      !fields.includes(entry?.field) ||
      (entry.direction !== 'asc' && entry.direction !== 'desc') ||
      levels.some(({ field }) => field === entry.field)
    )
      return 'Highest risk'
    levels.push({ field: entry.field, direction: entry.direction })
  }
  return levels
}

// Preserve the original quick orders and use them to resolve ties in custom sorts.
type Row = { who: Student; task: Task; subject: Course; risk: Risk; state: string; id: string }
const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byField: Record<SignalField, (a: Row, b: Row) => number> = {
  risk: (a, b) => a.risk.probability - b.risk.probability,
  due: (a, b) => Date.parse(a.task.due) - Date.parse(b.task.due),
  student: (a, b) => a.who.name.localeCompare(b.who.name),
  course: (a, b) => text.compare(a.subject.code, b.subject.code),
  kind: (a, b) => text.compare(a.task.kind, b.task.kind),
  title: (a, b) => text.compare(a.task.title, b.task.title),
  status: (a, b) => text.compare(a.state, b.state),
}
export function sortSignals<T extends Row>(
  rows: readonly T[],
  order: SignalOrder,
  openFirst: boolean,
  now = Date.now(),
): T[] {
  const urgent = order === 'Deadline urgency'
  const levels = Array.isArray(order) ? order : [signalPresets[urgent ? 'Highest risk' : order]]
  const rank = (r: Row) => urgencyRank(Date.parse(r.task.due), r.state === 'Open', now)
  const priorities = [...levels]
  for (const level of [
    signalPresets['Highest risk'],
    signalPresets['Due date'],
    { field: 'student', direction: 'asc' },
  ] as const) {
    if (!levels.some(({ field }) => field === level.field)) priorities.push(level)
  }
  return [...rows].sort((a, b) => {
    if (urgent) {
      const difference = rank(a) - rank(b)
      if (difference) return difference
    } else if (openFirst) {
      const group = Number(b.state === 'Open') - Number(a.state === 'Open')
      if (group) return group
    }
    for (const { field, direction } of priorities) {
      const difference = byField[field](a, b)
      if (difference) return direction === 'asc' ? difference : -difference
    }
    return a.task.id.localeCompare(b.task.id) || a.id.localeCompare(b.id)
  })
}
