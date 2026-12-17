import { linkedId } from './plan-actions.ts'
import { followingPlans } from './plan-series.ts'
import { isAssigned, type Data, type State } from './types.ts'

type StudyDraft = {
  kind: 'study'
  studentId: string
  courseId?: string
  taskId?: string
  editor?: 'plan' | 'reminder'
  itemId?: string
  saveId?: string
  following?: boolean
}

// Only a normal editor can opt in. A stale deletion, confirmation, delivery
// or toggle must be started again from the refreshed records.
export type Draft = { kind: 'record' } | { kind: 'goal'; key: string; onReview?: () => void } | StudyDraft

// A fresh server response can serialize an equivalent record in a different
// field order. Only the small set of records used by the editor needs sorting.
function snapshot(value: unknown) {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  )
}

function taskProgress(data: Data, studentId: string, id?: string) {
  return (
    id && [
      data.completed[studentId]?.includes(id) ?? false,
      data.grades.find((g) => g.studentId === studentId && g.taskId === id)?.points,
    ]
  )
}

// A retry reuses the mounted editor but applies its changes to fresh data.
// Protect the learner, both ends of a move, and every affected session/alert.
// Another learner's details and unrelated course edits cannot replace them.
function studyContext(data: Data, draft: StudyDraft) {
  const { studentId, editor, itemId, saveId, following } = draft
  const student = data.students.find((s) => s.id === studentId)
  if (!student || !saveId || (itemId && itemId !== saveId)) return null
  const enrollment = [...student.courseIds].sort().map((id) => {
    const start = student.enrolledAt?.[id]
    return [id, start && Date.parse(start)]
  })
  const context: unknown[] = [
    student.name,
    student.year,
    student.email,
    student.demo,
    student.emailOptIn,
    enrollment,
  ]
  const includeLink = ({ courseId, taskId }: { courseId?: string; taskId?: string }) => {
    if (taskId) {
      const task = data.tasks.find((t) => t.id === taskId)
      if (!task || !isAssigned(student, task) || (courseId && task.courseId !== courseId))
        return false
      courseId = task.courseId
      // A computed display suffix can change when a different task is added.
      context.push(
        [task.id, task.kind, task.title, task.maxPoints, Date.parse(task.due)],
        taskProgress(data, studentId, taskId),
        data.mailTaskTitles?.[taskId],
      )
    }
    if (!courseId) return editor === 'reminder'
    const course = data.courses.find((c) => c.id === courseId)
    if (!course || course.archived || !student.courseIds.includes(courseId)) return false
    context.push(course)
    return true
  }
  if (!includeLink(draft)) return null
  const mine = (row: { studentId: string }) => row.studentId === studentId
  const plans = data.plans.filter(mine)
  const reminders = data.reminders.filter(mine)
  const plan = plans.find((p) => p.id === saveId)
  const alarm = reminders.find((r) => r.id === saveId)
  if (!itemId) {
    // A previously accepted create can reappear after a lost response.
    if (editor === 'reminder' ? alarm : plan || reminders.some((r) => r.id === linkedId(saveId)))
      return null
  } else if (editor === 'reminder') {
    if (!alarm || !includeLink(alarm)) return null
    context.push(
      alarm,
      plans.find((p) => linkedId(p.id) === itemId),
    )
  } else {
    if (!plan || !includeLink(plan)) return null
    const batch = following ? followingPlans(plans, plan) : [plan]
    const byId = new Map(reminders.map((r) => [r.id, r]))
    batch.sort((a, b) => a.id.localeCompare(b.id))
    context.push(batch.map((p) => [p, byId.get(linkedId(p.id))]))
  }
  return snapshot(context)
}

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
  if (
    !same('emailEnabled') ||
    !same('mailTemplate') ||
    !same('mailManual') ||
    !same('mailCourses') ||
    before.emailConfigured !== fresh.emailConfigured
  )
    return false

  if (draft.kind === 'study') {
    if (profile.role === 'student' && profile.studentId !== draft.studentId) return false
    if (draft.editor && draft.saveId) {
      const original = studyContext(a, draft)
      return original !== null && original === studyContext(b, draft)
    }
  }

  if (draft.kind === 'goal') {
    const learner = a.students.find((s) => s.id + ':target' === draft.key)
    if (!learner || (profile.role === 'student' && learner.id !== profile.studentId)) return false
    // Room, name, schedule and grading details don't affect the weekly hours.
    // Keep the existing roster, section and task lifecycle guards.
    const sections = (data: Data) => data.courses.map((c) => [c.id, !!c.archived])
    const tasks = (data: Data) => data.tasks.map((t) => [t.id, t.courseId])
    return same('students') && snapshot(sections(a)) === snapshot(sections(b)) &&
      snapshot(tasks(a)) === snapshot(tasks(b)) &&
      a.preferences[draft.key] === b.preferences[draft.key]
  }

  // Older editors and multi-record forms need the full catalog check.
  if (!same('students') || !same('courses') || !same('tasks') || !same('mailTaskTitles'))
    return false
  if (draft.kind === 'study') {
    const { studentId, taskId } = draft
    if (!b.students.some((s) => s.id === studentId)) return false
    const schedule = (data: Data) => [
      taskProgress(data, studentId, taskId),
      data.plans.filter((p) => p.studentId === studentId),
      data.reminders.filter((r) => r.studentId === studentId),
    ]
    return JSON.stringify(schedule(a)) === JSON.stringify(schedule(b))
  }
  // A grade form can hold several unsaved pairs. Protect all of them.
  return profile.role === 'instructor' && same('grades')
}
