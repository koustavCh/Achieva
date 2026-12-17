import type { Data } from './types.ts'

// A colon is legal inside either ID. A pipe is excluded by identifier()
// and has the same byte length, even for a workspace at the storage limit.
export function taskAlertId(kind: 'risk' | 'due', student: string, task: string) {
  const separator = student.includes(':') || task.includes(':') ? '|' : ':'
  return kind + ':' + student + separator + task
}

export function legacyAlertId(key: string) {
  return !key.includes('|') && /^(due|risk):[^:]*:[^:]*:/.test(key)
}

// Run on the original, unrestricted snapshot before any edit or projection.
// A partial roster can make an ambiguous old key look unique. Never guess
// from current enrollment, risk, or the order in which learners appear.
export function upgradeAlertReads(data: Data) {
  const stamps = Object.entries(data.riskReadAt ?? {})
  if (!data.dismissed.some(legacyAlertId) && !stamps.some(([id]) => legacyAlertId(id))) return
  const students = new Set(data.students.map((s) => s.id))
  const tasks = new Set(data.tasks.map((t) => t.id))
  function resolve(key: string) {
    if (!legacyAlertId(key)) return key
    const kind = key.startsWith('risk:') ? 'risk' : 'due'
    const pair = key.slice(kind.length + 1)
    let match: string | undefined
    for (let i = pair.indexOf(':'); i >= 0; i = pair.indexOf(':', i + 1)) {
      const student = pair.slice(0, i)
      const task = pair.slice(i + 1)
      if (!students.has(student) || !tasks.has(task)) continue
      if (match) return undefined
      match = taskAlertId(kind, student, task)
    }
    return match
  }
  const reads = new Set<string>()
  for (const key of data.dismissed) {
    const id = resolve(key)
    if (id) reads.add(id)
  }
  data.dismissed = [...reads]
  if (data.riskReadAt) {
    const updated = new Map<string, number>()
    for (const [key, stamp] of stamps) {
      const id = resolve(key)
      if (id && reads.has(id) && (!updated.has(id) || id === key)) updated.set(id, stamp)
    }
    if (updated.size) data.riskReadAt = Object.fromEntries(updated)
    else delete data.riskReadAt
  }
}
