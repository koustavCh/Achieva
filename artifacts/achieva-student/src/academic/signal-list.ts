import { includesCourse, type CourseScope } from './course-scope.ts'
import { kinds, type Risk, type Kind } from './types.ts'
import { readDeadline } from './signal-deadline.ts'
import { parseSignalOrder } from './signal-sort.ts'

export const riskLevels = ['High', 'Moderate', 'Low'] as const
export const taskStates = ['Open', 'Completed', 'Graded'] as const
export type TaskState = (typeof taskStates)[number]

export function signalFocus(id: string | null, available: string[], scope: CourseScope) {
  if (id === null) return { id: null, outside: false }
  return { id, outside: !available.includes(id) || !includesCourse(scope, id) }
}

function choices<T extends string>(input: unknown, values: readonly T[], fallback: T[] = []): T[] {
  if (!Array.isArray(input) || input.some((x) => !values.includes(x))) return fallback
  return values.filter((v) => input.includes(v))
}
export function readSignalList(params: URLSearchParams, saved: unknown, viewer: string) {
  const record = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const s = record.viewer === viewer ? record : {}
  const personal = viewer.startsWith('student-')
  const status = choices(s.status, taskStates, params.has('task') ? [] : ['Open'])
  return {
    level: riskLevels.filter((l) => params.getAll('level').includes(l)),
    status,
    deadline: readDeadline(personal && (!status.length || status.includes('Open')) && s.deadline),
    kind: choices(s.kind, kinds),
    students:
      personal || params.has('student') || !Array.isArray(s.students)
        ? ([] as string[])
        : [...new Set(s.students.filter((v): v is string => typeof v === 'string' && !!v))],
    query: typeof s.query === 'string' ? s.query : '',
    sort: parseSignalOrder(s.sort, personal),
    openFirst: s.openFirst !== false,
    limit:
      typeof s.limit === 'number' && Number.isSafeInteger(s.limit) && s.limit > 0 ? s.limit : 12,
    scroll:
      typeof s.scroll === 'number' && Number.isFinite(s.scroll) && s.scroll > 0 ? s.scroll : 0,
    scopeKey: typeof s.scopeKey === 'string' ? s.scopeKey : null,
    temporaryCourse: personal && typeof s.temporaryCourse === 'string' ? s.temporaryCourse : null,
  }
}

export function riskURL(href: string, level: Risk['level'][], clearFocus: boolean) {
  const url = new URL(href)
  url.searchParams.delete('level')
  for (const l of level) url.searchParams.append('level', l)
  if (clearFocus) url.searchParams.delete('focusCourse')
  return url
}

// A roster selection that went out of scope must never broaden to all rows.
export function signalMatch(
  who: string,
  type: Kind,
  state: TaskState,
  students: ReadonlySet<string>,
  selectedKinds: readonly Kind[],
  statuses: readonly TaskState[],
) {
  return (
    (!students.size || students.has(who)) &&
    (!selectedKinds.length || selectedKinds.includes(type)) &&
    (!statuses.length || statuses.includes(state))
  )
}
