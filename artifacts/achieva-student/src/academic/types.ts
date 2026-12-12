export type Kind = 'Quiz' | 'Assignment' | 'Exam' | 'Project' | 'Lab' | 'Other'
export const kinds: Kind[] = ['Quiz', 'Assignment', 'Exam', 'Project', 'Lab', 'Other']
export type Student = {
  id: string
  name: string
  email: string
  year: string
  courseIds: string[]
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
export type Grade = { studentId: string; taskId: string; points: number }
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
}
export type Mail = {
  id: string
  studentId: string
  taskId: string
  to: string
  subject: string
  body: string
  status: 'preview' | 'sent' | 'failed' | 'queued'
  createdAt: string
  error?: string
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
export const score = (g: Grade, t: Task) => Math.round((g.points / t.maxPoints) * 1000) / 10
