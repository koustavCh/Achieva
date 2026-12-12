import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Modal } from './workspace'
import {
  signalFieldKeys,
  signalFields,
  signalPresets,
  parseSignalOrder,
  type SignalField,
  type SignalLevel,
  type SignalOrder,
} from './signal-sort'
import './instructor.css'

export function SignalSort({
  value,
  change,
  personal,
  openFirst,
}: {
  personal: boolean
  openFirst: boolean
  value: SignalOrder
  change: (next: SignalOrder) => void
}) {
  const fields = signalFieldKeys(personal)
  const [draft, setDraft] = useState<SignalLevel[] | null>(null)
  const close = () => setDraft(null)
  const commit = (next: SignalOrder) => {
    change(next)
    close()
  }
  const custom = Array.isArray(value)
  const summary = custom
    ? value
        .map(
          ({ field, direction }) =>
            signalFields[field][0] + ' · ' + signalFields[field][direction === 'asc' ? 1 : 2],
        )
        .join(', ')
    : value
  function move(index: number, offset: number) {
    if (!draft) return
    const next = [...draft]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    setDraft(next)
  }
  const unused = fields.find((k) => !draft?.some((l) => l.field === k))
  return (
    <>
      <select
        value={custom ? 'current' : value}
        aria-label="Sort signals"
        title={summary}
        onChange={(e) => {
          const key = e.target.value
          if (key === 'advanced') setDraft(custom ? value : [signalPresets[value]])
          else if (key === 'reset') commit('Highest risk')
          else if (key !== 'current') commit(parseSignalOrder(key, personal))
        }}
      >
        {Object.keys(signalPresets).map((key) => (
          <option key={key} value={key}>
            {key}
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
            {openFirst
              ? 'Open first is on. These priorities apply separately to open work and then to all other tasks.'
              : 'These priorities apply to the entire list.'}{' '}
            Each following field breaks ties.
          </p>
          <div className="insSortLevels">
            {draft.map(({ field, direction }, i) => {
              const update = (next: SignalLevel) =>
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
                        update({
                          field: e.target.value as SignalField,
                          direction: e.target.value === 'risk' ? 'desc' : 'asc',
                        })
                      }
                    >
                      {fields.map((k) => (
                        <option
                          key={k}
                          value={k}
                          disabled={k !== field && draft.some((l) => l.field === k)}
                        >
                          {signalFields[k][0]}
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
                        update({ field, direction: e.target.value as SignalLevel['direction'] })
                      }
                    >
                      <option value="asc">{signalFields[field][1]}</option>
                      <option value="desc">{signalFields[field][2]}</option>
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
            onClick={() =>
              unused &&
              setDraft([...draft, { field: unused, direction: unused === 'risk' ? 'desc' : 'asc' }])
            }
          >
            <Plus size={16} /> Add sorting level
          </button>
          <div className="insSortNotes">
            {draft.some((l) => l.field === 'status') && (
              <p>
                Task status sorts alphabetically.{' '}
                {openFirst
                  ? 'To mix all statuses, turn off Open first above the table.'
                  : 'A–Z places Completed before Graded, then Open.'}
              </p>
            )}
            <p>
              Any remaining ties use highest risk
              {personal ? ' and earliest deadline' : ', earliest deadline and student name'},
              skipping fields already chosen.
            </p>
          </div>
          <div className="actions insSortActions">
            <button className="textLink" onClick={() => setDraft([signalPresets['Highest risk']])}>
              Reset
            </button>
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                const preset = Object.entries(signalPresets).find(
                  ([, level]) =>
                    draft.length === 1 &&
                    level.field === draft[0].field &&
                    level.direction === draft[0].direction,
                )
                commit(preset ? parseSignalOrder(preset[0]) : draft)
              }}
            >
              Apply
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
