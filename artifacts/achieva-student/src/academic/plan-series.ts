import { linkedReminder, reminderReadAt, savePlan } from './plan-actions.ts'
import { retainLocalOccurrence } from './planner-time.ts'
import { id, type Data, type Plan } from './types.ts'

export type RepeatInterval = 'none' | 'daily' | 'weekly'

// Add local calendar intervals on a timeline without UTC offset changes.
// Converting each result back separately keeps a 10 AM session at 10 AM.
function wallTime(date: Date) {
  if (!Number.isFinite(+date)) throw new Error('Choose a valid start date and time.')
  return +date - date.getTimezoneOffset() * 60_000
}

function shift(start: Date, delta: number) {
  const local = wallTime(start) + delta
  if (!delta) return new Date(start)
  const nominal = new Date(local)
  if (!Number.isFinite(+nominal)) throw new Error('Choose a valid date range for the sessions.')
  const result = new Date(nominal.toISOString().slice(0, -1))
  if (wallTime(result) !== local) {
    throw new Error('A session falls in a skipped hour when clocks change. Choose another time.')
  }
  return retainLocalOccurrence(result, start)
}

export function repeatStarts(start: Date, interval: RepeatInterval, count: number): Date[] {
  if (interval === 'none') return [shift(start, 0)]
  if (!Number.isInteger(count) || count < 2 || count > 52) {
    throw new Error('Choose 2 to 52 sessions, including the first session.')
  }
  const days = interval === 'daily' ? 1 : 7
  return Array.from({ length: count }, (_, i) => shift(start, i * days * 86_400_000))
}

export function followingPlans(plans: Plan[], plan: Plan): Plan[] {
  if (plan.done || !plan.seriesId) return [plan]
  const start = Date.parse(plan.start)
  return plans
    .filter(
      (p) =>
        p.studentId === plan.studentId &&
        p.seriesId === plan.seriesId &&
        p.courseId === plan.courseId &&
        p.taskId === plan.taskId &&
        !p.done &&
        Date.parse(p.start) >= start,
    )
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
}

export function shiftedStarts(plans: Plan[], from: Plan, to: Date): Date[] {
  const delta = wallTime(to) - wallTime(new Date(from.start))
  return plans.map((p) => (p.id === from.id ? new Date(to) : shift(new Date(p.start), delta)))
}

type SeriesAlert = { leadMs: number; title: string; keep?: boolean }

export function saveSeries(
  d: Data,
  template: Plan,
  starts: Date[],
  originals: Plan[],
  alert?: SeriesAlert,
  draftId: (key: string) => string = id,
): void {
  if (
    !starts.length ||
    (originals.length && originals.length !== starts.length) ||
    originals.some((p) => p.studentId !== template.studentId)
  ) {
    throw new Error('The sessions changed. Please reopen this plan.')
  }
  const seriesId = !originals.length && starts.length > 1 ? draftId('series') : undefined
  // Prepare all dates before changing any saved records.
  const changes = starts.map((start, index) => {
    const prior = originals[index]
    const old = prior && linkedReminder(d, prior)
    const plan: Plan = {
      ...template,
      id: prior?.id ?? (index === 0 ? template.id : draftId('session:' + index)),
      start: start.toISOString(),
      done: prior?.done ?? false,
    }
    if (prior?.done && prior.completedAt) plan.completedAt = prior.completedAt
    else delete plan.completedAt
    const group = prior?.seriesId ?? seriesId
    if (group) plan.seriesId = group
    else delete plan.seriesId

    if (!alert || (alert.keep && !old)) return { plan }
    const keep = alert.keep && old
    const lead = keep ? Date.parse(prior.start) - Date.parse(keep.at) : alert.leadMs
    const at = new Date(+start - lead)
    return {
      plan,
      reminder: {
        // Changing when a reminder fires must preserve its own wording.
        title: old && old.title !== prior.title ? old.title : keep ? plan.title : alert.title,
        at: at.toISOString(),
        read: reminderReadAt(old, +at),
      },
    }
  })
  for (const { plan, reminder } of changes) savePlan(d, plan, reminder, draftId)
}
