import { useState } from 'react'
import { ChartNoAxesColumn, Download, SlidersHorizontal } from 'lucide-react'
import { Modal, useWorkspace } from './workspace'
import { kinds, meanLabel, type Course } from './types'
import { termLabel } from './course-identity'
import type { CourseSummary } from './course-list'
import {
  courseReport,
  reportRows,
  reportHeader,
  download,
  percent,
  weightsValid,
} from './course-report'

function WeightsEditor({ course, close }: { course: Course; close: () => void }) {
  const { save, busy } = useWorkspace()
  const [fields, update] = useState(() =>
    Object.fromEntries(kinds.map((k) => [k, String(course.weights?.[k] ?? 0)])),
  )
  const weights = Object.fromEntries(kinds.map((k) => [k, Number(fields[k])]))
  const total = Object.values(weights).reduce((sum, v) => sum + Math.round(v * 100), 0) / 100
  const commit = async (reset: boolean) => {
    if (!reset && !weightsValid(weights)) return
    if (
      await save(
        (d) => {
          const target = d.courses.find((c) => c.id === course.id)!
          if (reset) delete target.weights
          else target.weights = weights
        },
        reset ? 'Weights removed' : 'Analysis weights saved',
        reset ? undefined : { kind: 'record' },
      )
    )
      close()
  }
  return (
    <Modal title="Assessment weights" onClose={close}>
      <form
        className="insForm"
        onSubmit={(e) => {
          e.preventDefault()
          void commit(false)
        }}
      >
        <p className="insHelp">
          Set percentages for a separate weighted analysis of {course.code}. The class average,
          grades and risk model stay unchanged.
        </p>
        <div className="formGrid">
          {kinds.map((k) => (
            <label key={k} className="field">
              {k} (%)
              <input
                type="number"
                min={0}
                max={100}
                step={0.01}
                required
                value={fields[k]}
                onChange={(e) => update({ ...fields, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <p role="status">
          <b>Total {total}%</b> · Weights must add up to 100%.
        </p>
        <p className="insHelp">
          Each category uses the mean of its recorded percentages. Categories with no grades are
          skipped and the remaining weights are scaled to 100%.
        </p>
        <div className="actions">
          {course.weights && (
            <button type="button" className="btn" disabled={busy} onClick={() => commit(true)}>
              Remove weights
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button disabled={busy || !weightsValid(weights)} className="btn primary">
            Save weights
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function CompareCourses({
  results,
  group,
  show,
}: {
  results: CourseSummary[]
  group: string
  show: (id: string) => void
}) {
  const { risks } = useWorkspace()
  const [visible, toggle] = useState(false)
  const rows = visible ? results.map((s) => ({ s, report: courseReport(s, risks) })) : []
  return (
    <>
      <button className="btn" disabled={!results.length} onClick={() => toggle(true)}>
        <ChartNoAxesColumn size={17} />
        Compare courses
      </button>
      {visible && (
        <Modal wide title="Compare courses" onClose={() => toggle(false)}>
          <div className="insForm">
            <p className="insHelp">
              Showing {rows.length} visible sections. {group}. Narrow the list using the course and
              semester filters before comparing.
            </p>
            <div className="crScroll" tabIndex={0} role="region" aria-label="Course comparison">
              <table className="crTable">
                <thead>
                  <tr>
                    <th>Course</th>
                    <th>Students</th>
                    <th>Average</th>
                    <th>Graded</th>
                    <th>High risk</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ s, report: r }) => (
                    <tr key={s.course.id}>
                      <td>
                        <button
                          className="insLink"
                          aria-label={
                            s.course.code +
                            ' · ' +
                            s.course.name +
                            ' · Section ' +
                            s.course.section +
                            ' · ' +
                            termLabel(s.course)
                          }
                          onClick={() => {
                            toggle(false)
                            show(s.course.id)
                          }}
                        >
                          {s.course.code} · {s.course.name}
                        </button>
                        <small>
                          Section {s.course.section} · {termLabel(s.course)}
                        </small>
                      </td>
                      <td>{s.roster.length}</td>
                      <td>
                        {s.avg}
                        <small>
                          {r.weighted !== null ? 'Weighted ' + meanLabel(r.weighted) : ''}
                        </small>
                      </td>
                      <td>
                        {s.grades.length} / {r.assigned}
                        <small>{percent(r.coverage)}</small>
                      </td>
                      <td>{r.high ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="insHelp">
              High risk counts distinct students with at least one open high-risk task in a section.
              A student can appear in several sections. Archived sections have no active risk
              estimates.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => toggle(false)}>
                Close
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  download('Achieva-comparison', [
                    reportHeader,
                    ...rows.flatMap(({ s, report: r }) => reportRows(s, r, group, false)),
                  ])
                }
              >
                <Download size={16} />
                Export comparison CSV
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export function Performance({
  summary,
  group,
  highRisk,
}: {
  summary: CourseSummary
  group: string
  highRisk: () => void
}) {
  const { risks } = useWorkspace()
  const [configure, set] = useState(false)
  const [expanded, open] = useState(false)
  const r = courseReport(summary, risks)
  const c = summary.course
  return (
    <div className="crReport">
      <div className="acSpread">
        <div className="crFacts">
          <span>
            <b>
              {summary.grades.length} / {r.assigned}
            </b>{' '}
            graded {r.assigned > 0 ? '(' + percent(r.coverage) + ')' : ''}
          </span>
          {!c.archived && (
            <button className="acLink" onClick={highRisk}>
              {r.high} {r.high === 1 ? 'student' : 'students'} at high risk
            </button>
          )}
          {c.weights && (
            <span>
              Weighted average <b>{meanLabel(r.weighted)}</b>
            </span>
          )}
        </div>
        <div className="crFacts">
          <button className="acLink" aria-expanded={expanded} onClick={() => open(!expanded)}>
            <ChartNoAxesColumn size={16} />
            {expanded ? 'Hide breakdown' : 'See breakdown'}
          </button>
          {!c.archived && (
            <button className="acLink" onClick={() => set(true)}>
              <SlidersHorizontal size={15} />
              Assessment weights
            </button>
          )}
          <button
            className="acLink"
            onClick={() =>
              download('Achieva-' + c.code + '-' + c.section + '-' + termLabel(c), [
                reportHeader,
                ...reportRows(summary, r, group, true),
              ])
            }
          >
            <Download size={16} />
            Export CSV
          </button>
        </div>
      </div>
      {expanded && (
        <div className="crBreakdown">
          {r.breakdown
            .filter((b) => b.count || b.weight)
            .map((b) => (
              <div className="crBar" key={b.kind}>
                <span>
                  {b.kind} <small>({b.count})</small>
                </span>
                <span className="acTrack">
                  <i style={{ width: percent(b.mean ?? 0) }} />
                </span>
                <b>{meanLabel(b.mean)}</b>
                {c.weights && <small>{b.weight}% weight</small>}
              </div>
            ))}
          <p className="acNote">
            {!summary.grades.length ? 'No grades recorded. ' : ''}Counts refer to recorded grades.{' '}
            {c.weights
              ? 'The weighted average uses only categories with grades and positive weights. It does not change the class average or risk estimates.'
              : ''}
          </p>
        </div>
      )}
      {configure && <WeightsEditor course={c} close={() => set(false)} />}
    </div>
  )
}
