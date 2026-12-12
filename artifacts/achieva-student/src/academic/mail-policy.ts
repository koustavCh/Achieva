import type { Mail, Student } from './types.ts'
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

export function deliveryCounts(students: Student[]) {
  const optedIn = students.filter((s) => s.emailOptIn)
  return {
    optedIn: optedIn.length,
    eligible: optedIn.filter((s) => deliveryExclusion(s) === null).length,
  }
}

// A reminder waiting for its first attempt has no provider retry window yet.
export function retryExpired(mail: Mail, now: number) {
  return mail.status === 'failed' && !(now - Date.parse(mail.createdAt) < 23 * 3_600_000)
}
