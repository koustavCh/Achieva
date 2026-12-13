import { matchesMessage, type CourseScope } from './course-scope.ts'
import { signalTaskLabels } from './signal-task-labels.ts'
import { searchKey } from './student-identity.ts'
import {
  dateLabel,
  kinds,
  localInput,
  type Course,
  type Mail,
  type Student,
  type Task,
} from './types.ts'

export const mailLabels = {
  preview: 'Preview',
  waiting: 'Waiting',
  queued: 'Queued',
  sent: 'Accepted',
  failed: 'Failed',
} as const
export const mailFields = {
  created: ['Created', 'Oldest first', 'Newest first'],
  student: ['Student name', 'A–Z', 'Z–A'],
  course: ['Course code', 'A–Z', 'Z–A'],
  task: ['Task title', 'A–Z', 'Z–A'],
  kind: ['Task type', 'A–Z', 'Z–A'],
  due: ['Task deadline', 'Earliest first', 'Latest first'],
  status: ['Delivery status', 'A–Z', 'Z–A'],
} as const
export const mailPresets = {
  'Newest first': { field: 'created', direction: 'desc' },
  'Oldest first': { field: 'created', direction: 'asc' },
  'Student A–Z': { field: 'student', direction: 'asc' },
  'Course A–Z': { field: 'course', direction: 'asc' },
  'Task A–Z': { field: 'task', direction: 'asc' },
  'Earliest deadline': { field: 'due', direction: 'asc' },
  'Status A–Z': { field: 'status', direction: 'asc' },
} as const
export type MailLevel = { field: keyof typeof mailFields; direction: 'asc' | 'desc' }
export type MailOrder = keyof typeof mailPresets | MailLevel[]
export type MailRow = {
  m: Mail
  who?: Student
  task?: Task
  course?: Pick<Course, 'code' | 'name' | 'section' | 'semester' | 'year'>
  dueLabel?: string
  currentTitle?: string
  currentTerms?: string
  // Empty for historical attempts with no qualifier. Undefined for current tasks.
  historicalDetail?: string
}

export function receiptCourse(course: NonNullable<MailRow['course']>) {
  return [
    course.code,
    course.section && 'Section ' + course.section,
    course.semester && course.year && course.semester + ' ' + course.year,
  ]
    .filter(Boolean)
    .join(' · ')
}

// Before the snapshot field existed, the v11 plain-text message itself
// recorded the exact section, assessment, type and UTC deadline.
function historicalContext(m: Mail, current?: Task) {
  if (m.status !== 'sent' && m.status !== 'failed') return
  if (m.snapshot) return m.snapshot
  const lines = m.body?.split('\n')
  if (!lines || lines[0] !== 'Here’s a study reminder for this task.') return
  const [code, name, ...section] = (lines[2] || '').split(' · ')
  const term = /^(Winter|Spring|Summer|Fall) (\d{4})$/.exec(section.at(-1) ?? '')
  if (term) section.pop()
  const item = /^(.+) \(([^)]+)\)( · .+)?$/.exec(lines[3] || '')
  const time = Date.parse((lines[4] || '').replace(/^Due /, ''))
  const kind = kinds.find((k) => k === item?.[2])
  if (!code || !name || !item || !kind || !Number.isFinite(time)) return
  return {
    detail: item[3] ?? '',
    course: {
      code,
      name,
      section: section.join(' · ').replace(/^Section /, ''),
      ...(term ? { semester: term[1], year: Number(term[2]) } : {}),
    },
    task: {
      id: m.taskId,
      courseId: current?.courseId ?? '',
      title: item[1],
      kind,
      due: new Date(time).toISOString(),
      maxPoints: current?.maxPoints ?? 0,
    },
  }
}
export const emptyFilters = {
  query: '',
  students: [] as string[],
  tasks: [] as string[],
  statuses: [] as string[],
  from: '',
  through: '',
}
export type MailFilters = typeof emptyFilters
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const key: Record<MailLevel['field'], (row: MailRow) => string | number | undefined> = {
  created: (r) => Date.parse(r.m.createdAt),
  student: (r) => r.who?.name ?? r.m.to,
  course: (r) => r.course?.code,
  task: (r) => r.task?.title,
  kind: (r) => r.task?.kind,
  due: (r) => r.task && Date.parse(r.task.due),
  status: (r) => mailLabels[r.m.status],
}
export function mailRows(
  mail: Mail[],
  students: Map<string, Student>,
  tasks: Map<string, Task>,
  courses: Map<string, Course>,
  scope: CourseScope,
): MailRow[] {
  // Use the complete task list, even when a duplicate has no reminders of its own.
  const label = signalTaskLabels([...tasks.values()], [...courses.values()])
  return mail.flatMap((m) => {
    const who = students.get(m.studentId)
    const current = tasks.get(m.taskId)
    const historic = historicalContext(m, current)
    const task = historic?.task ?? current
    if (!matchesMessage(scope, who, task)) return []
    const course = historic?.course ?? (task && courses.get(task.courseId))
    const historicalDetail = historic || m.status === 'sent' ? (historic?.detail ?? '') : undefined
    const dueLabel =
      task &&
      (historicalDetail !== undefined ? dateLabel(task.due) + historicalDetail : label(task).due)
    // An unresolved attempt can still be found from the current course and task.
    // The attempt itself keeps the names, deadline and reference it was sent with.
    const updated = current && current.courseId === task?.courseId ? current : undefined
    const currentCourse = updated && courses.get(updated.courseId)
    const currentTerms =
      m.status === 'failed' && updated
        ? [updated.title, currentCourse && receiptCourse(currentCourse), currentCourse?.name].join(
            ' ',
          )
        : undefined
    return [
      {
        m,
        who,
        task,
        course,
        dueLabel,
        currentTitle: updated?.title,
        currentTerms,
        historicalDetail,
      },
    ]
  })
}

// A task can have receipts from multiple revisions. Keep one selectable ID
// while indexing all the names and references in this course selection.
export function mailTaskOptions(rows: MailRow[], oldTitles?: Record<string, string[]>) {
  const groups = new Map<
    string,
    { primary: MailRow; titles: Map<string, string>; terms: Set<string> }
  >()
  for (const row of rows) {
    const { m, task, course, dueLabel, currentTitle } = row
    if (!task) continue
    let group = groups.get(m.taskId)
    if (!group) {
      group = { primary: row, titles: new Map(), terms: new Set() }
      groups.set(m.taskId, group)
    }
    const prior = group.primary.m
    const newer =
      m.createdAt > prior.createdAt || (m.createdAt === prior.createdAt && m.id > prior.id)
    // Live reminders take precedence over previous attempts, regardless of order.
    const history = row.historicalDetail !== undefined
    const priorHistory = group.primary.historicalDetail !== undefined
    if (history !== priorHistory ? priorHistory : newer) group.primary = row
    for (const title of [task.title, currentTitle]) {
      if (title) group.titles.set(searchKey(title), title)
    }
    if (row.currentTerms) group.terms.add(row.currentTerms)
    group.terms.add([course?.name, course && receiptCourse(course), task.kind, dueLabel].join(' '))
  }
  return Array.from(groups, ([id, { primary, titles, terms }]) => {
    const { course, dueLabel } = primary
    const task = primary.task!
    const name = task.title
    if (primary.currentTitle) {
      for (const title of oldTitles?.[id] ?? []) titles.set(searchKey(title), title)
    }
    titles.delete(searchKey(name))
    const code =
      course && (primary.historicalDetail !== undefined ? receiptCourse(course) : course.code)
    const otherNames = titles.size
      ? 'Also recorded as ' + [...titles.values()].sort().join(', ')
      : ''
    return {
      id,
      name,
      group: task.kind,
      detail: [code, task.kind, dueLabel, otherNames].filter(Boolean).join(' · '),
      keywords: [...terms].sort().join(' '),
    }
  })
}
export function listMail(rows: MailRow[], filters: MailFilters, order: MailOrder) {
  const search = searchKey(filters.query)
  const students = new Set(filters.students),
    tasks = new Set(filters.tasks),
    statuses = new Set(filters.statuses)
  const filtered = rows.filter(({ m, who, task, course, dueLabel, currentTerms }) => {
    if (
      (students.size && !students.has(m.studentId)) ||
      (tasks.size && !tasks.has(m.taskId)) ||
      (statuses.size && !statuses.has(mailLabels[m.status]))
    )
      return false
    if (filters.from || filters.through) {
      const day = localInput(new Date(m.createdAt)).slice(0, 10)
      if ((filters.from && day < filters.from) || (filters.through && day > filters.through))
        return false
    }
    return (
      !search ||
      searchKey(
        [
          who?.name,
          m.to,
          task?.title,
          task?.kind,
          course?.code,
          course?.name,
          m.subject,
          m.snapshot?.detail,
          course && receiptCourse(course),
          task && dateLabel(task.due),
          task?.due,
          dueLabel,
          currentTerms,
          m.status === 'sent' || m.status === 'failed' ? m.body?.split('\n')[4] : undefined,
        ].join(' '),
      ).includes(search)
    )
  })
  const levels: MailLevel[] = Array.isArray(order) ? [...order] : [mailPresets[order]]
  if (!levels.some((l) => l.field === 'created')) levels.push(mailPresets['Newest first'])
  return filtered.sort((a, b) => {
    for (const { field, direction } of levels) {
      const x = key[field](a),
        y = key[field](b)
      if (x === undefined || y === undefined) {
        if (x !== y) return x === undefined ? 1 : -1
        continue
      }
      const diff =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : collator.compare(String(x), String(y))
      if (diff) return direction === 'asc' ? diff : -diff
    }
    return a.m.id.localeCompare(b.m.id)
  })
}

// Only restore list preferences. A recipient selection or send confirmation
// always belongs to a fresh review of the current workspace version.
export function readMailList(value: unknown): { filters: MailFilters; order: MailOrder } {
  const stored = value as { filters?: Partial<MailFilters>; order?: MailOrder } | null
  const f = stored?.filters
  const strings = (ids: unknown) =>
    Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? [...new Set<string>(ids)] : []
  const date = (d?: string) =>
    typeof d === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().startsWith(d)
      ? d
      : ''
  const filters = {
    query: typeof f?.query === 'string' ? f.query : '',
    students: strings(f?.students),
    tasks: strings(f?.tasks),
    statuses: strings(f?.statuses).filter((s) => Object.values<string>(mailLabels).includes(s)),
    from: date(f?.from),
    through: date(f?.through),
  }
  if (filters.through && filters.from > filters.through) filters.from = filters.through = ''
  const order = stored?.order
  if (typeof order === 'string' && Object.hasOwn(mailPresets, order)) return { filters, order }
  if (
    Array.isArray(order) &&
    order.length &&
    order.length <= Object.keys(mailFields).length &&
    order.every(
      (level) =>
        typeof level?.field === 'string' &&
        Object.hasOwn(mailFields, level.field) &&
        (level.direction === 'asc' || level.direction === 'desc'),
    ) &&
    new Set(order.map((l) => l.field)).size === order.length
  )
    return { filters, order: order.map(({ field, direction }) => ({ field, direction })) }
  return { filters, order: 'Newest first' }
}
