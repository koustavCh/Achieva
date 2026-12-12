import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Modal } from './workspace'
import {
  gradeFieldKeys,
  gradeFields,
  gradeLevels,
  gradePresets,
  parseGradeOrder,
  type GradeField,
  type GradeLevel,
  type GradeOrder,
} from './grade-sort'

export function GradeSort({
  value,
  change,
}: {
  value: GradeOrder
  change: (next: GradeOrder) => void
}) {
  const [draft, setDraft] = useState<GradeLevel[] | null>(null)
  const close = () => setDraft(null)
  const commit = (next: GradeOrder) => {
    change(next)
    close()
  }
  const custom = Array.isArray(value)
  const summary = custom
    ? value
        .map(
          ({ field, direction }) =>
            gradeFields[field][0] + ' · ' + gradeFields[field][direction === 'asc' ? 1 : 2],
        )
        .join(', ')
    : gradePresets[value]
  function move(index: number, offset: number) {
    if (!draft) return
    const next = [...draft]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    setDraft(next)
  }
  const unused = gradeFieldKeys.find((k) => !draft?.some((l) => l.field === k))
  return (
    <>
      <select
        value={custom ? 'current' : value}
        aria-label="Sort grades"
        title={summary}
        onChange={(e) => {
          const key = e.target.value
          if (key === 'advanced') setDraft(custom ? value : [gradeLevels(value)[0]])
          else if (key === 'reset') commit('recorded')
          else if (key !== 'current') commit(parseGradeOrder(key))
        }}
      >
        {Object.entries(gradePresets).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
        {custom && (
          <option value="current" disabled>
            Custom order
          </option>
        )}
        <option value="advanced">Advanced sorting…</option>
        {custom && <option value="reset">Reset sorting</option>}
      </select>
      {draft && (
        <Modal title="Advanced sorting" onClose={close} wide>
          <p className="insSortHint">
            Sort by the first field, then use each following field to break ties.
          </p>
          <div className="insSortLevels">
            {draft.map(({ field, direction }, i) => {
              const update = (next: GradeLevel) =>
                setDraft(draft.map((v, idx) => (i === idx ? next : v)))
              return (
                <div
                  className="insSortLevel"
                  key={i}
                  role="group"
                  aria-label={'Priority ' + (i + 1)}
                >
                  <div className="insPriority">{i + 1}</div>
                  <label className="field">
                    {i ? 'Then by' : 'Sort by'}
                    <select
                      aria-label={'Sort field ' + (i + 1)}
                      data-initial-focus={i === 0 ? '' : undefined}
                      value={field}
                      onChange={(e) =>
                        update({ field: e.target.value as GradeField, direction: 'asc' })
                      }
                    >
                      {gradeFieldKeys.map((k) => (
                        <option
                          key={k}
                          value={k}
                          disabled={k !== field && draft.some((l) => l.field === k)}
                        >
                          {gradeFields[k][0]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Direction
                    <select
                      aria-label={'Direction ' + (i + 1)}
                      value={direction}
                      onChange={(e) =>
                        update({ field, direction: e.target.value as GradeLevel['direction'] })
                      }
                    >
                      <option value="asc">{gradeFields[field][1]}</option>
                      <option value="desc">{gradeFields[field][2]}</option>
                    </select>
                  </label>
                  <div className="insSortTools">
                    <button
                      className="insTool"
                      title="Move up"
                      aria-label={'Move level ' + (i + 1) + ' up'}
                      disabled={!i}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      className="insTool"
                      title="Move down"
                      aria-label={'Move level ' + (i + 1) + ' down'}
                      disabled={i === draft.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      className="insTool insRed"
                      title="Remove level"
                      aria-label={'Remove level ' + (i + 1)}
                      disabled={draft.length === 1}
                      onClick={() => setDraft(draft.filter((_, idx) => idx !== i))}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <button
            className="btn insSortAdd"
            disabled={!unused}
            onClick={() => unused && setDraft([...draft, { field: unused, direction: 'asc' }])}
          >
            <Plus size={16} /> Add sorting level
          </button>
          <div className="insSortNotes">
            {draft.some((l) => l.field === 'risk') && (
              <p>
                Risk estimates the chance of scoring below 70% on each task. The model uses
                synthetic training data.
              </p>
            )}
            {draft.some((l) => l.field === 'score' || l.field === 'risk') && (
              <p>Missing scores or risk estimates sort last within each group.</p>
            )}
          </div>
          <div className="actions insSortActions">
            <button className="textLink" onClick={() => setDraft([gradeLevels('recorded')[0]])}>
              Reset
            </button>
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() =>
                commit(
                  draft.length === 1 && draft[0].field === 'status' && draft[0].direction === 'asc'
                    ? 'recorded'
                    : draft,
                )
              }
            >
              Apply
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
