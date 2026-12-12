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
export type Course = {
  id: string
  code: string
  name: string
  instructor: string
  room: string
  section: string
  color: string
}
export type Task = {
  id: string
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
export type Plan = {
  id: string
  studentId: string
  courseId: string
  taskId?: string
  title: string
  start: string
  minutes: number
  done: boolean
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
  students: Student[]
  courses: Course[]
  tasks: Task[]
  grades: Grade[]
  plans: Plan[]
  reminders: Reminder[]
  completed: Record<string, string[]>
  dismissed: string[]
  preferences: Record<string, string>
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
  error?: string
  retryBlocked?: boolean
}
export type State = {
  version: number
  data: Data
  mail: Mail[]
  emailConfigured: boolean
  ownerName: string
}
export type View = 'instructor' | 'advisor' | 'student'
export type Workspace = State & {
  view: View
  student: Student | undefined
  scope: CourseScope
  setScope: (next: CourseScope) => void
  courseId: string
  setCourseId: (id: string) => void
  risks: Risk[]
  retryMail: (id: string) => Promise<boolean>
  save: (update: (draft: Data) => void, message?: string) => Promise<boolean>
  busy: boolean
  navigate: (path: string) => void
  notify: (message: string) => void
  switchView: (view: View, studentId?: string) => void
}
export const id = () => crypto.randomUUID()
export function localInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function dateLabel(iso: string) {
  return new Date(iso).toLocaleString('en-US', {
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

// Keep the full percentages for ranking and aggregation.
export const rawScore = (g: Grade, t: Task) => (g.points / t.maxPoints) * 100
export const score = (g: Grade, t: Task) => roundGrade(rawScore(g, t))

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

export function averageGrade(scores: readonly number[]) {
  const value = meanGrade(scores)
  return value === null ? '—' : value.toFixed(1) + '%'
}
