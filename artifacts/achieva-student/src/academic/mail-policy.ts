import { riskBand } from './risk.ts'
import type { Course, Mail, Student, Risk, Data } from './types.ts'
import { validEmail } from './student-email.ts'

// A valid roster address can still be a placeholder. Share the same exclusions
// between the instructor's controls and the server that claims deliveries.
export function deliveryExclusion(student: Student) {
  if (student.demo || /^st-\d+$/.test(student.id)) return 'Sample students stay in preview mode.'
  if (!student.emailOptIn) return 'This student has not opted in to email.'
  if (!validEmail(student.email)) return 'Check the student’s email address in Students.'
  const domain = student.email.split('@')[1].toLowerCase()
  if (
    /(^|\.)(example\.(com|net|org|edu)|university\.edu|test|invalid|example|localhost)$/.test(
      domain,
    )
  )
    return 'Placeholder addresses stay in preview mode.'
  return null
}

// Consent belongs to a student even when their last course is archived.
// Eligibility additionally requires an enrollment in the active set being counted.
export function deliveryCounts(students: Student[], courses: Pick<Course, 'id' | 'archived'>[]) {
  const active = new Set(courses.filter((c) => !c.archived).map((c) => c.id))
  const optedIn = students.filter((s) => s.emailOptIn)
  return {
    optedIn: optedIn.length,
    eligible: optedIn.filter(
      (s) => s.courseIds.some((id) => active.has(id)) && deliveryExclusion(s) === null,
    ).length,
  }
}

// A retry gets a fresh reservation without extending its original retry window.
// Older outbox entries may predate the separate reservation timestamp.
export function reservationExpiresAt(mail: Mail) {
  return (mail.reservedAt ?? Date.parse(mail.firstAttemptAt ?? mail.createdAt)) + 90_000
}

// A reminder waiting for its first attempt has no provider retry window yet.
export function retryExpired(mail: Mail, now: number) {
  return (
    mail.status === 'failed' &&
    !(now - Date.parse(mail.firstAttemptAt ?? mail.createdAt) < 23 * 3_600_000)
  )
}

// A grade edit can change the model's historical start without interrupting
// an open preview. Only a subsequent High run advances its Created date.
export function previewRestarted(mail: Mail, start: number | undefined) {
  return (
    mail.status === 'preview' &&
    !mail.firstAttemptAt &&
    start !== undefined &&
    start > (mail.previewHighSince ?? Date.parse(mail.createdAt))
  )
}

// calculateRisks already limits its output to assigned work in active courses.
// Keep overdue high-risk pairs available for review. Delivery independently
// requires a strictly future deadline, even after a successful database claim.
export const mailPair = ({ studentId, taskId }: Pick<Mail, 'studentId' | 'taskId'>) =>
  JSON.stringify([studentId, taskId])
export function openHighRisks(data: Pick<Data, 'grades' | 'completed'>, risks: Risk[]) {
  const graded = new Set(data.grades.map(mailPair))
  return risks.filter(
    (r) =>
      Number.isFinite(r.probability) &&
      riskBand(r.probability) === 'High' &&
      !graded.has(mailPair(r)) &&
      !data.completed[r.studentId]?.includes(r.taskId),
  )
}
