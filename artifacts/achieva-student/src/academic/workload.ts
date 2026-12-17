import { localDay, plannerDate, plannerPath, studyWeek } from './planner-time.ts'
import type { Plan, Workspace } from './types.ts'

// An empty write would still advance the workspace version and interrupt
// an instructor's pending grade. Closing an unchanged goal is purely local.
export async function saveWeeklyGoal(
  save: Workspace['save'],
  key: string,
  target: number,
  goal: string,
  unconfirmed = false,
) {
  if (Number(goal) === target) {
    // An earlier write may have committed. Ask the session to verify it,
    // including when 14 was an implicit default with no stored preference.
    if (unconfirmed) return save(() => {}, undefined, { kind: 'goal', key })
    return true
  }
  return save((data) => {
    data.preferences[key] = goal
  }, 'Study goal saved', { kind: 'goal', key })
}

// Paging back to this week resumes the rolling view. A date supplied by a
// Planner link stays pinned until the user explicitly changes weeks.
export function workloadSearch(next?: Date, today = new Date()) {
  return next && !studyWeek(next).contains(today) ? '?date=' + localDay(next) : ''
}

export function workloadWeek(query: string, today: Date) {
  const { days, contains } = studyWeek(plannerDate(query) ?? today)
  const current = contains(today)
  const planner = current ? '/planner' : plannerPath('week', days[0])
  const addBlock = planner + (current ? '?new=1' : '&new=1')
  return { days, contains, current, planner, addBlock }
}

// Progress belongs to the scheduled week. A streak instead records the days
// on which a block was marked complete, ending today or yesterday.
export function studyStreak(plans: Plan[], today: Date) {
  const active = new Set<string>()
  let legacy = false
  for (const plan of plans) {
    if (!plan.done) continue
    if (!plan.completedAt) legacy = true
    active.add(localDay(new Date(plan.completedAt ?? plan.start)))
  }
  const cursor = new Date(today)
  cursor.setHours(12, 0, 0, 0)
  if (!active.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1)
  let days = 0
  while (active.delete(localDay(cursor))) {
    days++
    cursor.setDate(cursor.getDate() - 1)
  }
  return { days, legacy }
}
