import { legacyAlertId } from '../src/academic/task-alert'
import { validTemplate } from '../src/academic/mail-template'
import { weightsValid } from '../src/academic/course-report'
import { meetingProblem } from '../src/academic/class-meetings'
import { identityProblem } from '../src/academic/course-identity'
import { validEmail } from '../src/academic/student-email'
import { isAssigned, kinds, maxStudyMinutes, type Data } from '../src/academic/types'

export class Problem extends Error {
  status: number
  retryAfter?: number

  constructor(message: string, status = 422, retryAfter?: number) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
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

// A tab opened on an earlier version can still post an indistinguishable
// read or unread action. Stop the whole save rather than guessing the pair.
export function requireCurrentAlertId(id: unknown) {
  if (typeof id === 'string' && legacyAlertId(id))
    throw new Problem('Alert identifiers changed. Reload the page and review the alerts before saving.')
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
  if (previous) dismissed.forEach(requireCurrentAlertId)
  check(
    data.mailTemplate === undefined || validTemplate(data.mailTemplate),
    'Invalid reminder template.',
  )
  const courseById = distinct(courses, 'course')
  check(
    data.mailManual === undefined || typeof data.mailManual === 'boolean',
    'Invalid delivery mode.',
  )
  if (data.mailCourses !== undefined) {
    check(
      Array.isArray(data.mailCourses) &&
        (!data.emailEnabled || data.mailCourses.length > 0) &&
        new Set(data.mailCourses).size === data.mailCourses.length &&
        data.mailCourses.every((id) => courseById.has(id)),
      'Choose valid courses for email delivery.',
    )
  }
  const studentById = distinct(students, 'student')
  const taskById = distinct(tasks, 'task')
  distinct(plans, 'plan')
  distinct(reminders, 'reminder')
  for (const c of courses) {
    const scheduleIssue = meetingProblem(c.meetings)
    check(!scheduleIssue, scheduleIssue)
    check(
      text(c.code) &&
        text(c.name) &&
        (c.weights === undefined || weightsValid(c.weights)) &&
        (c.archived === undefined || typeof c.archived === 'boolean') &&
        [c.instructor, c.room, c.section, c.color].every(
          (v) => typeof v === 'string' && v.length <= 160,
        ),
      'Invalid course.',
    )
  }
  const previousCourses = new Map(previous?.courses.map((c) => [c.id, c]))
  for (const c of courses) {
    const old = previousCourses.get(c.id)
    if (!old || JSON.stringify(c) !== JSON.stringify(old)) {
      const problem = identityProblem(c, courses)
      check(!problem, problem)
      check(
        text(c.code, 24) &&
          text(c.section, 24) &&
          text(c.instructor) &&
          text(c.room) &&
          text(c.color, 24),
        'Enter a course code, section, instructor and location.',
      )
    }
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
    // The server derives reference suffixes only for restricted reads.
    // A workspace write always has a prior snapshot without these fields.
    if (Object.hasOwn(t, 'displayRef'))
      check(
        Array.isArray(data.studyPeers) &&
          typeof t.displayRef === 'string' &&
          t.displayRef.length >= Math.min(6, t.id.length) &&
          t.id.endsWith(t.displayRef) &&
          (!previous || previous.tasks.some((p) => p.id === t.id && p.displayRef === t.displayRef)),
        'Task references are read-only.',
      )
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
    check(p.seriesId === undefined || identifier(p.seriesId), 'Invalid study series ID.')
    check(p.completedAt === undefined || date(p.completedAt), 'Invalid study completion time.')
    check(
      p.courseId &&
        Number.isInteger(p.minutes) &&
        p.minutes > 0 &&
        p.minutes <= maxStudyMinutes &&
        date(p.start) &&
        typeof p.done === 'boolean',
      'Choose a course, date and duration of 1 to 1,440 minutes.',
    )
  }
  for (const r of reminders)
    check(date(r.at) && typeof r.read === 'boolean', 'Invalid reminder time or status.')

  // Archiving freezes the section's academic records. Only deleting an entire
  // student may remove their archived enrollments and marks without a restore.
  const archived = new Set(courses.filter((c) => c.archived).map((c) => c.id))
  if (previous && archived.size) {
    const restore = 'Restore the archived section before changing its roster, tasks or grades.'
    for (const s of students) {
      const old = oldStudents.get(s.id)
      for (const cid of new Set([...(old?.courseIds ?? []), ...s.courseIds])) {
        if (!archived.has(cid)) continue
        check(
          !!old?.courseIds.includes(cid) === s.courseIds.includes(cid) &&
            old?.enrolledAt?.[cid] === s.enrolledAt?.[cid],
          restore,
        )
      }
    }
    const frozen = new Set<string>()
    for (const task of previous.tasks) {
      if (!archived.has(task.courseId)) continue
      const current = taskById.get(task.id)
      check(
        current &&
          current.courseId === task.courseId &&
          current.title === task.title &&
          current.kind === task.kind &&
          current.maxPoints === task.maxPoints &&
          current.due === task.due,
        restore,
      )
      frozen.add(task.id)
    }
    for (const task of tasks) check(!archived.has(task.courseId) || frozen.has(task.id), restore)
    const marks = new Map<string, number>()
    for (const g of previous.grades)
      if (frozen.has(g.taskId) && studentById.has(g.studentId))
        marks.set(JSON.stringify([g.studentId, g.taskId]), g.points)
    for (const g of grades) {
      if (!frozen.has(g.taskId)) continue
      const pair = JSON.stringify([g.studentId, g.taskId])
      check(marks.get(pair) === g.points, restore)
      marks.delete(pair)
    }
    check(marks.size === 0, restore)
  }
}
