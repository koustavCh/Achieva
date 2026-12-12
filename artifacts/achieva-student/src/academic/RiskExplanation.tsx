import { coefficients, modelVersion, riskBand, riskPercent } from './risk'
import { rawScore, score, type Grade, type Risk, type Task } from './types'

const display = (x: number) =>
  Number(x.toFixed(4)).toLocaleString('en-US', {
    maximumFractionDigits: 4,
  })

export function earned(grade: Grade, task: Task) {
  const pct = score(grade, task)
  const label = pct === 70 && rawScore(grade, task) < 70 ? 'below 70%' : pct + '%'
  return grade.points + '/' + task.maxPoints + ' (' + label + ')'
}

export function SavedEstimate({ grade }: { grade: Grade }) {
  const saved = grade.riskAtEntry
  if (!saved) return <p className="sgFine">No estimate was saved when this grade was entered.</p>
  const when = new Date(saved.at).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return (
    <p className="sgFine">
      <strong>At first grade entry</strong> · {riskPercent(saved.probability)} (
      {riskBand(saved.probability)}) · {when} · Model {saved.model}. This value stays fixed when a
      grade is corrected.
    </p>
  )
}

export function RiskExplanation({ risk }: { risk: Risk }) {
  const n = risk.priorCount
  const rounded = Number(risk.probability.toFixed(4))
  const nearBoundary = [0.3, 0.6].find((limit) => risk.probability < limit && rounded >= limit)
  const f = risk.factors
  const terms = [
    ['Starting log-odds', coefficients.intercept],
    ['Grade and trend', f.gradeTerm],
    ['Open workload', f.loadTerm],
    ['Task type', f.kindTerm],
    ['Total log-odds (z)', f.logit],
  ] as const
  return (
    <details className="sgMath">
      <summary>Show calculation</summary>
      <div>
        <p>
          <strong>1. Adjust the average.</strong> Add one assumed score of 80% to the {n} earlier{' '}
          {n === 1 ? 'grade' : 'grades'}. Divide the total by {n + 1} to get {display(f.adjusted)}%.
        </p>
        <p>
          <strong>2. Account for the trend.</strong>{' '}
          {f.older ? (
            <>
              The older average minus the latest deadline average is {display(f.gap)} points. Limit
              the difference to ±15, then multiply by {f.older}/{n + 1}. The adjusted change is{' '}
              {display(f.decline)} points.
            </>
          ) : (
            <>There are fewer than two graded deadlines, so the change is zero.</>
          )}{' '}
          Subtract {display(coefficients.drop / coefficients.shortfall)} times this change from the
          adjusted average. The result
          {f.bounded ? ' after applying the ' + f.floor + '–100% limit' : ''} is{' '}
          {display(f.effective)}%.{' '}
          {f.bounded &&
            'Each earlier grade allows up to 10 points below 70%, with a maximum shortfall of 30 points.'}
        </p>
        <p>
          <strong>3. Add the contributions.</strong> Multiply (70 − {display(f.effective)}) by{' '}
          {display(coefficients.shortfall)} ÷ 10 for the grade and trend contribution. Multiply the
          open task count ({f.load}) by {display(coefficients.load)} for the workload contribution.
          Add both to the starting value and task type adjustment.
        </p>
        <dl>
          {terms.map(([label, amount]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{display(amount)}</dd>
            </div>
          ))}
        </dl>
        <p>
          <strong>4. Convert to a probability.</strong> The logistic formula 1 ÷ (1 + e<sup>−z</sup>
          ) gives{' '}
          {nearBoundary ? 'just under ' + nearBoundary : 'about ' + display(risk.probability)}. That
          puts this task in the <strong>{risk.level}</strong> band.
        </p>
        <p className="sgFine">
          Model {modelVersion} · The steps show rounded numbers. Risk levels use the full
          probability.
        </p>
      </div>
    </details>
  )
}
