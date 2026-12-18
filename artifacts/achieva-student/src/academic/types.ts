import type { CourseScope } from './course-scope.ts'
export type Kind = 'Quiz' | 'Assignment' | 'Exam' | 'Project' | 'Lab' | 'Other'
export const kinds: Kind[] = ['Quiz', 'Assignment', 'Exam', 'Project', 'Lab', 'Other']
export type Student = {
  id: string
  name: string
  email: string
  year: string
  courseIds: string[]
  // Courses without a recorded enrollment time retain their full task history.
  enrolledAt?: Record<string, string>
  emailOptIn: boolean
  demo?: boolean
}
export type ClassMeeting = {
  day: number // Monday = 0
  kind: string
  start: string
  end: string
  from?: string
  until?: string
}
export type Course = {
  meetings?: ClassMeeting[]
  id: string
  code: string
  name: string
  instructor: string
  room: string
  section: string
  color: string
  archived?: boolean
  weights?: Partial<Record<Kind, number>>
  semester?: string
  year?: number
}
export type Task = {
  id: string
  // Display-only suffix of this task's ID on a restricted student response.
  readonly displayRef?: string
  courseId: string
  title: string
  kind: Kind
  due: string
  maxPoints: number
}
export type Grade = {
  studentId: string
  taskId: string
  points: number
  riskAtEntry?: { at: string; probability: number; model: string }
}
export const maxStudyMinutes = 1440
export type Plan = {
  id: string
  seriesId?: string
  studentId: string
  courseId: string
  taskId?: string
  title: string
  start: string
  minutes: number
  done: boolean
  // Absent for unfinished sessions and completions recorded before Version 27.
  completedAt?: string
}
export type Reminder = {
  id: string
  studentId: string
  title: string
  at: string
  read: boolean
  courseId?: string
  taskId?: string
}
export type Data = {
  studyPeers?: Array<{ name: string; courseIds: string[]; circleIds: string[] }>
  students: Student[]
  courses: Course[]
  tasks: Task[]
  grades: Grade[]
  plans: Plan[]
  reminders: Reminder[]
  completed: Record<string, string[]>
  dismissed: string[]
  riskReadAt?: Record<string, number>
  preferences: Record<string, string>
  mailTemplate?: import('./mail-template.ts').MailTemplate
  mailManual?: boolean
  mailCourses?: string[]
  mailTaskTitles?: Record<string, string[]>
  emailEnabled: boolean
}
export type Risk = {
  studentId: string
  taskId: string
  probability: number
  level: 'Low' | 'Moderate' | 'High'
  reasons: string[]
  priorCount: number
  factors: {
    adjusted: number
    older: number
    gap: number
    decline: number
    effective: number
    floor: number
    bounded: boolean
    load: number
    gradeTerm: number
    loadTerm: number
    kindTerm: number
    logit: number
  }
}
export type Mail = {
  id: string
  studentId: string
  taskId: string
  to: string
  subject: string
  body: string
  status: 'preview' | 'waiting' | 'sent' | 'failed' | 'queued'
  createdAt: string
  previewHighSince?: number // Retrospective grade edits can move the calculated High start.
  firstAttemptAt?: string
  reservedAt?: number
  retryAfter?: number // Earliest next submission after a provider rate limit, in UTC milliseconds.
  snapshot?: {
    task: Task
    course: Pick<Course, 'id' | 'code' | 'name' | 'section' | 'semester' | 'year'>
    detail?: string
  }
  error?: string
  retryBlocked?: boolean
  failureReason?: string
}
export type MailTarget = Pick<Mail, 'studentId' | 'taskId'> & { status: 'preview' | 'waiting' }
export type Profile = { role: View; studentId: string; expiresAt: number }
export type State = {
  teamRecipient?: string
  profile: Profile
  storage?: { usedBytes: number; maxBytes: number }
  version: number
  data: Data
  mail: Mail[]
  providerHold?: number
  emailConfigured: boolean
  deliverySetup?: {
    keyPresent: boolean
    senderPresent: boolean
    testOnly: boolean
    inbox?: string
  }
  ownerName: string
}
export type View = 'instructor' | 'student'
export type InboxDraft = {
  text: string
  attempt?: Pick<import('./inbox-types.ts').InboxReply, 'requestId' | 'body' | 'to'>
}
export type Workspace = State & {
  catalog: Data
  view: View
  student: Student | undefined
  scope: CourseScope
  setScope: (next: CourseScope) => void
  courseId: string
  setCourseId: (id: string) => void
  risks: Risk[]
  sendMail: (targets: MailTarget[]) => Promise<boolean>
  retryMail: (id: string) => Promise<boolean>
  testDelivery: () => Promise<string>
  inboxRequest: <T>(path: string, options?: { signal?: AbortSignal; body?: unknown }) => Promise<T>
  // Exists only for the current instructor's visit to Emails, above the resettable shell.
  inboxDrafts?: { mailbox: string; drafts: Map<string, InboxDraft> }
  save: (
    update: (draft: Data) => void,
    message?: string,
    draft?: import('./draft-recovery.ts').Draft,
  ) => Promise<boolean>
  busy: boolean
  unconfirmedGoal?: string
  navigate: (
    path: string,
    mode?: 'opt-in-roster' | 'course-list' | 'alerts-unread' | 'alerts-all' | { temporaryCourse: string },
  ) => void
  notify: (message: string) => void
  switchView: (view: View, studentId?: string) => void
}
// Login personas stay fixed. Instructor previews follow the selected roster record.
export const accountNames = { instructor: 'Prof Zheng', student: 'Maya Patel' } as const

export const id = () => crypto.randomUUID()
export function localInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
// Recover the other occurrence of a repeated local minute. Use the actual
// offset change (which can be half an hour) and preserve any saved seconds.
export function repeatedTimes(at: Date) {
  if (!Number.isFinite(+at)) return []
  for (const delta of [-86_400_000, 86_400_000]) {
    const offset = new Date(+at + delta).getTimezoneOffset() - at.getTimezoneOffset()
    if (!offset) continue
    const other = new Date(+at + offset * 60_000)
    if (localInput(other) === localInput(at)) return offset > 0 ? [at, other] : [other, at]
  }
  return []
}

export function dateLabel(iso: string) {
  const date = new Date(iso)
  return date.toLocaleString('en-US', {
    timeZoneName: repeatedTimes(date).length ? 'short' : undefined,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
export function isAssigned(student: Student, task: Task): boolean {
  if (!student.courseIds.includes(task.courseId)) return false
  const start = student.enrolledAt?.[task.courseId]
  return start === undefined || Date.parse(task.due) >= Date.parse(start)
}

// Read the same decimal digits that survive saving a grade, including scientific notation.
// The integer ratio keeps equivalent marks such as 84/100 and 16.8/20 identical
// before aggregation, sorting and modelling. Never round scores to create ties.
function decimal(value: number): [bigint, number] {
  const [digits, exp] = String(value).split('e')
  const [whole, fraction = ''] = digits.split('.')
  return [BigInt(whole + fraction), Number(exp ?? 0) - fraction.length]
}

function gradeRatio(points: number, maximum: number): [bigint, bigint] {
  const [n, a] = decimal(points)
  const [d, b] = decimal(maximum)
  return a >= b ? [n * 10n ** BigInt(a - b), d] : [n, d * 10n ** BigInt(b - a)]
}

export function rawScore(g: Pick<Grade, 'points'>, t: Pick<Task, 'maxPoints'>) {
  const { points } = g
  const { maxPoints } = t
  if (Number.isInteger(points) && Number.isInteger(maxPoints)) return (points / maxPoints) * 100
  const [n, d] = gradeRatio(points, maxPoints)
  if (d <= Number.MAX_SAFE_INTEGER) return (Number(n) / Number(d)) * 100

  // Long decimal inputs can exceed the safe integer range. Reduce before
  // converting to numbers so equivalent fractions still divide identically.
  let a = n
  let b = d
  while (b) [a, b] = [b, a % b]
  const denominator = Number(d / a)
  if (!Number.isFinite(denominator)) return (points * 100) / maxPoints
  return (Number(n / a) / denominator) * 100
}

export const score = (g: Grade, t: Task) => roundGrade(rawScore(g, t))

// Resolve the academic target using the entered decimals even if a nearby
// score rounds onto the 70% boundary in the table or the grade preview.
export function gradePercent(g: Grade, t: Task) {
  const pct = score(g, t)
  if (pct !== 70) return pct + '%'
  const [n, d] = gradeRatio(g.points, t.maxPoints)
  const difference = 10n * n - 7n * d
  return difference < 0n ? '<70%' : difference > 0n ? '>70%' : '70%'
}

// Round half up for display. The division and scaling in rawScore can place
// an exact midpoint a few floating-point steps below its decimal value.
export function roundGrade(value: number) {
  const tenths = value * 10
  const tolerance = 3 * Number.EPSILON * tenths
  return Math.round(tenths + tolerance) / 10
}

export function rawMeanGrade(scores: readonly number[]) {
  if (!scores.length) return null
  if (scores.length === 1) return scores[0]
  // A canonical order makes the result independent of the table's sort.
  // Kahan summation carries each addition's lost precision into the next.
  let sum = 0
  let error = 0
  for (const value of [...scores].sort((a, b) => a - b)) {
    const corrected = value - error
    const next = sum + corrected
    error = next - sum - corrected
    sum = next
  }
  return sum / scores.length
}

export function meanGrade(scores: readonly number[]) {
  const mean = rawMeanGrade(scores)
  return mean === null ? null : roundGrade(mean)
}

// Keep numeric chart points and CSV cells on the same side of the academic
// target as the unrounded mean. This is a display rule only, never a risk input.
export function reportedMean(value: number | null) {
  if (value === null) return null
  const rounded = roundGrade(value)
  if (rounded !== 70 || value === 70) return rounded
  // Remove floating-point noise even when the clean result is exactly 70.
  // Individual scores still use gradePercent's exact decimal comparison.
  return Number(value.toPrecision(15))
}

export function meanLabel(value: number | null) {
  const shown = reportedMean(value)
  if (shown === null) return '—'
  if (shown === 70 || roundGrade(shown) !== 70) return shown.toFixed(1) + '%'
  const hundredths = roundGrade(shown * 10) / 10
  if (hundredths === 70) return shown < 70 ? '<70%' : '>70%'
  return hundredths.toFixed(2) + '%'
}

export function averageGrade(scores: readonly number[]) {
  return meanLabel(rawMeanGrade(scores))
}
