import type { State } from './types.ts'

// Only a normal editor can opt in. A stale deletion, confirmation, delivery
// or toggle must be started again from the refreshed records.
export type Draft =
  | { kind: 'record' }
  | { kind: 'goal'; key: string }
  | { kind: 'study'; studentId: string; taskId?: string }

export function canKeepDraft(draft: Draft, before: State, fresh: State) {
  const profile = fresh.profile
  if (
    fresh.version <= before.version ||
    profile.role !== before.profile.role ||
    profile.studentId !== before.profile.studentId ||
    profile.expiresAt !== before.profile.expiresAt ||
    profile.expiresAt <= Date.now() ||
    fresh.mail.some((m) => m.status === 'queued')
  )
    return false

  const a = before.data
  const b = fresh.data
  const same = (key: keyof typeof a) => JSON.stringify(a[key]) === JSON.stringify(b[key])
  // Keep the same roster, course, assignment and delivery context. Compare
  // raw snapshots, independent of the viewer's filters or the ticking clock.
  if (
    !same('students') ||
    !same('courses') ||
    !same('tasks') ||
    !same('emailEnabled') ||
    !same('mailTemplate') ||
    !same('mailManual') ||
    !same('mailCourses') ||
    !same('mailTaskTitles')
  )
    return false

  if (draft.kind === 'goal') return a.preferences[draft.key] === b.preferences[draft.key]
  if (draft.kind === 'study') {
    const { studentId, taskId } = draft
    if (
      (profile.role === 'student' && profile.studentId !== studentId) ||
      !b.students.some((s) => s.id === studentId)
    )
      return false
    const schedule = (data: typeof a) => [
      data.plans.filter((p) => p.studentId === studentId),
      data.reminders.filter((r) => r.studentId === studentId),
    ]
    if (JSON.stringify(schedule(a)) !== JSON.stringify(schedule(b))) return false
    if (!taskId) return true
    const linkedState = (data: typeof a) => [
      data.completed[studentId]?.includes(taskId) ?? false,
      data.grades.find((g) => g.taskId === taskId && g.studentId === studentId)?.points,
    ]
    return JSON.stringify(linkedState(a)) === JSON.stringify(linkedState(b))
  }
  // A grade form can hold several unsaved pairs. Protect all of them.
  return profile.role === 'instructor' && same('grades')
}
