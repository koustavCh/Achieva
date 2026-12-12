import { calculateRisks, modelVersion } from '../src/academic/risk'
import type { Data, Grade } from '../src/academic/types'

const pair = ({ studentId, taskId }: Pick<Grade, 'studentId' | 'taskId'>) =>
  JSON.stringify([studentId, taskId])

// Keep one server-owned estimate per grade. Existing grades without a snapshot
// predate this feature and cannot be reliably reconstructed at their entry time.
export function captureGradeRisk(before: Data, after: Data, now: number) {
  const previous = new Map(before.grades.map((grade) => [pair(grade), grade]))
  const added = new Map<string, Grade>()
  for (const grade of after.grades) {
    const key = pair(grade)
    const prior = previous.get(key)
    delete grade.riskAtEntry
    if (!prior) added.set(key, grade)
    else if (prior.riskAtEntry) grade.riskAtEntry = prior.riskAtEntry
  }
  if (!added.size) return

  // The predictor excludes each target's own score. A batch uses one instant
  // and the same validated course history as the rest of this save.
  const at = new Date(now).toISOString()
  for (const risk of calculateRisks(after, now)) {
    const grade = added.get(pair(risk))
    if (grade) grade.riskAtEntry = { at, probability: risk.probability, model: modelVersion }
  }
}
