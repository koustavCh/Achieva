import { taskAlertId } from './task-alert.ts'
import { deliveryExclusion, mailPair, openHighRisks } from './mail-policy.ts'
import { renderReminder } from './mail-template.ts'
import { calculateRisks } from './risk.ts'
import { riskIntervals } from './risk-reads.ts'
import { reminderDetail } from './task-details.ts'
import type { Mail, MailTarget, State } from './types.ts'
import { currentWorkspace } from './workspace-request.ts'
import { workspaceUpdate, type WorkspaceUpdate } from './workspace-update.ts'

// Match only a single posted score or the current learner's target. No
// deletion, enrollment, delivery setting or other edit can be acknowledged.
export function checkableRecord(state: State, changes: WorkspaceUpdate, studentId?: string) {
  const { fields, grades, alerts } = changes
  if (alerts?.length || fields.emailEnabled !== state.data.emailEnabled) return false
  const keys = Object.keys(fields).filter((k) => k !== 'emailEnabled')
  if (!studentId)
    return (
      state.profile.role === 'instructor' &&
      !keys.length &&
      grades.length === 1 &&
      grades[0][2] !== null
    )
  const target = studentId + ':target'
  const preferences = fields.preferences
  return (
    !grades.length &&
    keys.length === 1 &&
    keys[0] === 'preferences' &&
    !!preferences &&
    typeof preferences[target] === 'string' &&
    preferences[target] !== state.data.preferences[target] &&
    JSON.stringify(preferences) ===
      JSON.stringify({ ...state.data.preferences, [target]: preferences[target] }) &&
    (state.profile.role === 'instructor' || state.profile.studentId === studentId)
  )
}

// Compare the actual delta. The server owns prediction metadata and can
// expire read flags between requests without an intervening user edit.
function exactChange(before: State, next: State, expected: WorkspaceUpdate) {
  const reads = new Set(before.data.dismissed)
  if (next.data.dismissed.some((id) => !reads.delete(id))) return false
  if ([...reads].some((id) => !id.startsWith('risk:'))) return false
  const observed = workspaceUpdate(before.data, {
    ...next.data,
    dismissed: before.data.dismissed,
  })
  return JSON.stringify(observed) === JSON.stringify(expected)
}

function sameMessage(before: State, preview: Mail, receipt: Mail) {
  if (
    receipt.studentId !== preview.studentId ||
    receipt.taskId !== preview.taskId ||
    receipt.to !== preview.to ||
    receipt.subject !== preview.subject ||
    receipt.body !== preview.body ||
    receipt.createdAt !== preview.createdAt ||
    !receipt.firstAttemptAt ||
    !(Date.parse(receipt.firstAttemptAt) >= Date.parse(receipt.createdAt)) ||
    (preview.firstAttemptAt && receipt.firstAttemptAt !== preview.firstAttemptAt)
  )
    return false
  if (receipt.id === preview.id) return true
  // A High interval beginning between saves creates a read-only preview.
  // Its temporary ID is not stored. A retry must always keep its original ID.
  if (
    preview.status !== 'preview' ||
    preview.firstAttemptAt ||
    before.mail.some((m) => m.id === receipt.id)
  )
    return false
  const created = Date.parse(preview.createdAt)
  const start = riskIntervals(before.data, Date.parse(receipt.firstAttemptAt), preview.studentId)
  return start.get(taskAlertId('risk', preview.studentId, preview.taskId)) === created
}

// A grade can claim automatic reminders in the same write. Accept the second
// revision only for a new, finalized claim on the exact resulting records.
// This confirms the score, never inbox placement or even provider acceptance.
function automaticGradeResult(before: State, next: State, learner: string) {
  if (
    before.profile.role !== 'instructor' ||
    !before.emailConfigured ||
    !next.emailConfigured ||
    !before.data.emailEnabled ||
    before.data.mailManual ||
    before.mail.some((m) => m.status === 'queued') ||
    next.mail.some((m) => m.status === 'queued')
  )
    return false
  const prior = new Map(before.mail.map((m) => [mailPair(m), m]))
  const results = next.mail.filter((m) => {
    const old = prior.get(mailPair(m))
    return (m.status === 'sent' || m.status === 'failed') && old?.status !== m.status
  })
  if (!results.length || results.length > 8 || new Set(results.map(mailPair)).size !== results.length)
    return false
  const instant = results[0].firstAttemptAt
  if (!instant || !Number.isFinite(Date.parse(instant))) return false
  const at = Date.parse(instant)
  const data = next.data
  const eligible = new Set(openHighRisks(data, calculateRisks(data, at)).map(mailPair))
  return results.every((m) => {
    const old = prior.get(mailPair(m))
    const student = data.students.find((s) => s.id === m.studentId)
    const task = data.tasks.find((t) => t.id === m.taskId)
    const course = data.courses.find((c) => c.id === task?.courseId)
    if (
      m.firstAttemptAt !== instant ||
      !eligible.has(mailPair(m)) ||
      !student ||
      deliveryExclusion(student) ||
      student.email !== m.to ||
      !task ||
      !course ||
      !(Date.parse(task.due) > at) ||
      (data.mailCourses && !data.mailCourses.includes(course.id)) ||
      m.snapshot?.task.id !== task.id ||
      m.snapshot.task.courseId !== course.id ||
      m.snapshot.task.due !== task.due ||
      m.snapshot.task.title !== task.title ||
      m.snapshot.task.kind !== task.kind ||
      m.snapshot.task.maxPoints !== task.maxPoints ||
      m.snapshot.course.id !== course.id ||
      (m.status === 'failed' && !m.error)
    )
      return false
    if (old) return old.status === 'preview' && !old.firstAttemptAt && sameMessage(before, old, m)
    // The new grade itself can create the first preview for this learner.
    const text = renderReminder(course, task, data.mailTemplate, reminderDetail(task, data.tasks))
    return (
      m.studentId === learner &&
      m.createdAt === instant &&
      m.subject === text.subject &&
      m.body === text.body
    )
  })
}

export function matchesRecordSave(
  before: State,
  next: State,
  changes: WorkspaceUpdate,
  studentId?: string,
) {
  return (
    currentWorkspace(next, before) &&
    checkableRecord(before, changes, studentId) &&
    exactChange(before, next, changes) &&
    (next.version === before.version + 1 ||
      (changes.grades.length === 1 &&
        next.version === before.version + 2 &&
        automaticGradeResult(before, next, changes.grades[0][0])))
  )
}

// A manual send writes a reservation and then a result. Only stored receipts
// for the exact reviewed messages can establish provider acceptance.
export function deliveryReceipt(
  before: State,
  next: State,
  selection?: MailTarget[],
  retry?: string,
) {
  if (
    !currentWorkspace(next, before) ||
    before.profile.role !== 'instructor' ||
    next.version !== before.version + 2 ||
    !before.emailConfigured ||
    !before.data.emailEnabled ||
    !exactChange(before, next, { fields: { emailEnabled: true }, grades: [] })
  )
    return
  const reviewed = selection
    ? selection.map((target) =>
        before.mail.find(
          (m) =>
            m.studentId === target.studentId &&
            m.taskId === target.taskId &&
            m.status === target.status,
        ),
      )
    : [before.mail.find((m) => m.id === retry && ['failed', 'waiting'].includes(m.status))]
  if (!reviewed.length || new Set(reviewed).size !== reviewed.length) return
  for (const item of reviewed) {
    if (!item) return
    const found = next.mail.filter(
      (m) => m.status === 'sent' && m.studentId === item.studentId && m.taskId === item.taskId,
    )
    if (found.length !== 1 || !sameMessage(before, item, found[0])) return
  }
  return reviewed.length + ' of ' + reviewed.length + ' accepted by the provider.'
}
