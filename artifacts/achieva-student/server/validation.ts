import { validEmail } from '../src/academic/student-email'
import { isAssigned, kinds, type Data } from '../src/academic/types'

export class Problem extends Error {
  status: number

  constructor(message: string, status = 422) {
    super(message)
    this.status = status
  }
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Problem(message)
}

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function text(value: unknown, limit = 160): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value)
  )
}

function identifier(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(id) && !(id in Object.prototype)
}

export { validEmail }

function date(value: unknown) {
  if (
    !text(value, 40) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return false
  const day = value.slice(0, 10)
  return new Date(day).toISOString().slice(0, 10) === day
}

function distinct<T extends { id: string }>(rows: T[], label: string) {
  const result = new Map<string, T>()
  for (const row of rows) {
    check(
      object(row) && identifier(row.id) && !result.has(row.id),
      'Invalid or duplicate ' + label + ' ID.',
    )
    result.set(row.id, row)
  }
  return result
}

// Check the complete proposed snapshot before any write, including cross-record links.
export function validate(value: unknown, previous?: Data): asserts value is Data {
  check(object(value), 'Invalid workspace.')
  const data = value as unknown as Data
  const { students, courses, tasks, grades, plans, reminders, completed, dismissed, preferences } =
    data
  for (const records of [students, courses, tasks, grades, plans, reminders, dismissed]) {
    check(Array.isArray(records), 'Invalid workspace records.')
  }
  check(
    typeof data.emailEnabled === 'boolean' && object(completed) && object(preferences),
    'Invalid preferences.',
  )
  check(
    Object.entries(preferences).every(
      ([key, v]) => text(key, 300) && typeof v === 'string' && v.length <= 4096,
    ),
    'Invalid preference.',
  )
  check(
    dismissed.every((v) => text(v, 300)),
    'Invalid dismissed alerts.',
  )
  const courseById = distinct(courses, 'course')
  const studentById = distinct(students, 'student')
  const taskById = distinct(tasks, 'task')
  distinct(plans, 'plan')
  distinct(reminders, 'reminder')
  for (const c of courses) {
    check(
      text(c.code) &&
        text(c.name) &&
        [c.instructor, c.room, c.section, c.color].every(
          (v) => typeof v === 'string' && v.length <= 160,
        ),
      'Invalid course.',
    )
  }
  const oldStudents = new Map(previous?.students.map((s) => [s.id, s]))
  const emails = new Set<string>()
  for (const s of students) {
    check(text(s.name, 100) && text(s.year, 50), 'Enter a name and year.')
    const old = oldStudents.get(s.id)
    // Don't strand a whole saved workspace because an older version accepted
    // a malformed address. It can't be used for new consent or delivery.
    const unchangedLegacy = old && old.email === s.email && (!s.emailOptIn || old.emailOptIn)
    check(validEmail(s.email) || unchangedLegacy, 'Enter a valid student email address.')
    const email = s.email.toLowerCase()
    check(!emails.has(email), 'That email is already in the roster.')
    emails.add(email)
    check(
      Array.isArray(s.courseIds) &&
        s.courseIds.length > 0 &&
        new Set(s.courseIds).size === s.courseIds.length &&
        s.courseIds.every((c) => courseById.has(c)),
      'Invalid course enrollment.',
    )
    if (s.enrolledAt !== undefined) {
      check(object(s.enrolledAt), 'Invalid enrollment dates.')
      for (const [courseId, start] of Object.entries(s.enrolledAt)) {
        check(s.courseIds.includes(courseId), 'Remove enrollment dates for unselected courses.')
        // Use an absolute instant so the browser and Worker agree across time zones.
        check(
          date(start) &&
            /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(start),
          'Specify a valid enrollment timestamp with its time zone.',
        )
      }
    }
    check(
      typeof s.emailOptIn === 'boolean' && [undefined, true, false].includes(s.demo),
      'Invalid email preference.',
    )
    check(!old?.demo || s.demo, 'Sample accounts must remain in preview mode.')
    check(!s.demo || !s.emailOptIn, 'Samples cannot receive live emails.')
    check(
      !s.emailOptIn || !old || old.email.toLowerCase() === email,
      'Save the new address first, then confirm email consent.',
    )
  }
  for (const t of tasks) {
    check(
      courseById.has(t.courseId) && kinds.includes(t.kind) && text(t.title) && date(t.due),
      'Check the task title, course, type and date.',
    )
    check(
      Number.isFinite(t.maxPoints) && t.maxPoints > 0 && t.maxPoints <= 1000000,
      'Maximum points must be above zero and at most 1,000,000.',
    )
  }
  function enrolled(studentId: string, courseId: string) {
    return !!studentById.get(studentId)?.courseIds.includes(courseId)
  }
  function enrollmentTask(studentId: string, taskId: string) {
    const task = taskById.get(taskId)
    const student = studentById.get(studentId)
    check(
      task && student && isAssigned(student, task),
      'This task falls outside the student’s enrollment.',
    )
    return task
  }
  const seen = new Set<string>()
  for (const grade of grades) {
    check(object(grade), 'Invalid grade.')
    const task = enrollmentTask(grade.studentId, grade.taskId)
    const pair = JSON.stringify([grade.studentId, grade.taskId])
    check(!seen.has(pair), 'Each task can have only one grade per student.')
    seen.add(pair)
    check(
      Number.isFinite(grade.points) && grade.points >= 0 && grade.points <= task.maxPoints,
      'The grade must be between zero and the maximum points.',
    )
  }
  for (const [studentId, ids] of Object.entries(completed)) {
    check(
      studentById.has(studentId) && Array.isArray(ids) && ids.length === new Set(ids).size,
      'Invalid completed tasks.',
    )
    for (const id of ids) enrollmentTask(studentId, id)
  }
  for (const item of [...plans, ...reminders]) {
    check(
      studentById.has(item.studentId) && text(item.title),
      'A student and a title of up to 160 characters are required.',
    )
    if (item.courseId !== undefined)
      check(enrolled(item.studentId, item.courseId), 'The student is not enrolled in this course.')
    if (item.taskId !== undefined) {
      const task = enrollmentTask(item.studentId, item.taskId)
      check(
        item.courseId === undefined || task.courseId === item.courseId,
        'The task and course do not match.',
      )
    }
  }
  for (const p of plans) {
    check(
      p.courseId &&
        Number.isInteger(p.minutes) &&
        p.minutes > 0 &&
        p.minutes <= 1440 &&
        date(p.start) &&
        typeof p.done === 'boolean',
      'Choose a course, date and duration of 1 to 1,440 minutes.',
    )
  }
  for (const r of reminders)
    check(date(r.at) && typeof r.read === 'boolean', 'Invalid reminder time or status.')
}
