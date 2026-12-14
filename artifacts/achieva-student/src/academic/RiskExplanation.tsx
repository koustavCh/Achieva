import { coefficients, modelVersion, riskBand, riskPercent } from './risk'
import { gradePercent, type Grade, type Risk, type Task } from './types'

const display = (x: number) =>
  Number(x.toFixed(4)).toLocaleString('en-US', {
    maximumFractionDigits: 4,
  })

export function earned(grade: Grade, task: Task) {
  return grade.points + '/' + task.maxPoints + ' (' + gradePercent(grade, task) + ')'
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
  // The model's adjusted value includes exactly one 80% prior. Recover the
  // unrounded sum for display only. Never score from the numbers shown here.
  const gradeTotal = Math.max(0, f.adjusted * (n + 1) - 80)
  const scale = coefficients.drop / coefficients.shortfall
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
        <section>
          <h4>1. Adjust the course average</h4>
          <p>
            {n ? (
              <>
                {n === 1
                  ? 'One course grade is eligible.'
                  : 'All ' + n + ' eligible course grades count equally.'}{' '}
                Add one assumed score of 80% to the sum of the percentages.
              </>
            ) : (
              <>With no eligible course grades, the model starts from the assumed 80%.</>
            )}
          </p>
          <p className="sgEquation">
            ({display(gradeTotal)} + 80) ÷ {n + 1} ≈ {display(f.adjusted)}%
          </p>
        </section>
        <section>
          <h4>2. Account for recent grades</h4>
          <p>
            {f.older ? (
              <>
                The older average minus the average at the latest graded deadline is{' '}
                {display(f.gap)} percentage points. Limit the gap to ±15, then multiply by {f.older}
                /{n + 1}. This gives {display(f.decline)} points. A positive gap raises risk and a
                negative gap lowers it, subject to the limits below.
              </>
            ) : (
              <>Fewer than two different graded deadlines are available, so the change is zero.</>
            )}
          </p>
          <p className="sgEquation">
            {display(f.adjusted)} − {display(scale)} × ({display(f.decline)}) ≈{' '}
            {display(f.adjusted - scale * f.decline)}%
          </p>
          <p>
            Use a floor of {f.floor}% and a ceiling of 100%. The floor starts at 70% and drops 10
            points per eligible grade, down to 40%.{' '}
            {f.bounded ? 'After applying the limit, the' : 'The'} effective score is{' '}
            <strong>{display(f.effective)}%</strong>.
          </p>
        </section>
        <section>
          <h4>3. Add the effects on log-odds</h4>
          <p>
            Positive terms raise the probability and negative terms lower it. The grade term
            measures the distance from 70%. Workload counts up to three other open tasks due within
            72 hours before or after this task, across active courses. Task type is measured
            relative to a quiz.
          </p>
          <p className="sgEquation">
            Grade = (70 − {display(f.effective)}) × {display(coefficients.shortfall)} ÷ 10
            <br />
            Workload = {f.load} × {display(coefficients.load)}
          </p>
        </section>
        <dl>
          {terms.map(([label, amount]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{display(amount)}</dd>
            </div>
          ))}
        </dl>
        <section>
          <h4>4. Convert log-odds to probability</h4>
          <p>Use the total above as z in the logistic formula.</p>
          <p className="sgEquation">
            p = 1 ÷ (1 + e<sup>−z</sup>)<br />= 1 ÷ (1 + e<sup>{display(-f.logit)}</sup>) ≈{' '}
            {display(risk.probability)}
          </p>
          <p>
            {nearBoundary && <>The unrounded value is just below {nearBoundary}. </>}
            The estimated chance of scoring below 70% is{' '}
            <strong>{riskPercent(risk.probability)}</strong>. This falls in the{' '}
            <strong>{risk.level}</strong> band.
          </p>
          <p className="sgFine">Low is below 30%. Moderate starts at 30% and High starts at 60%.</p>
        </section>
        <p className="sgFine">
          Model {modelVersion} · The steps show rounded numbers. Risk levels use the full
          probability.
        </p>
      </div>
    </details>
  )
}
