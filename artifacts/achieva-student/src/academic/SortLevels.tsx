import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Modal } from './workspace'
import type { ReactNode } from 'react'
import './instructor.css'
type Level<K> = { field: K; direction: 'asc' | 'desc' }
export function SortLevels<K extends string>({
  draft,
  setDraft,
  fields,
  labels,
  initial,
  hint,
  notes,
  close,
  apply,
  descending,
}: {
  draft: Level<K>[]
  setDraft: (levels: Level<K>[]) => void
  fields: K[]
  labels: Record<K, readonly [string, string, string]>
  initial: Level<K>
  hint: ReactNode
  notes: ReactNode
  close: () => void
  apply: (levels: Level<K>[]) => void
  descending: K
}) {
  function move(index: number, offset: number) {
    if (!draft) return
    const next = [...draft]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    setDraft(next)
  }
  const unused = fields.find((k) => !draft?.some((l) => l.field === k))
  return (
    <Modal title="Advanced sorting" onClose={close} wide>
      <p className="insSortHint">{hint} Each following field breaks ties.</p>
      <div className="insSortLevels">
        {draft.map(({ field, direction }, i) => {
          const update = (next: Level<K>) => setDraft(draft.map((v, idx) => (i === idx ? next : v)))
          return (
            <div className="insSortLevel" key={i} role="group" aria-label={'Priority ' + (i + 1)}>
              <div className="insPriority">{i + 1}</div>
              <label className="field">
                {i ? 'Then by' : 'Sort by'}
                <select
                  aria-label={'Sort field ' + (i + 1)}
                  data-initial-focus={i === 0 ? '' : undefined}
                  value={field}
                  onChange={(e) =>
                    update({
                      field: e.target.value as K,
                      direction: e.target.value === descending ? 'desc' : 'asc',
                    })
                  }
                >
                  {fields.map((k) => (
                    <option
                      key={k}
                      value={k}
                      disabled={k !== field && draft.some((l) => l.field === k)}
                    >
                      {labels[k][0]}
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
                    update({ field, direction: e.target.value as Level<K>['direction'] })
                  }
                >
                  <option value="asc">{labels[field][1]}</option>
                  <option value="desc">{labels[field][2]}</option>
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
          setDraft([...draft, { field: unused, direction: unused === descending ? 'desc' : 'asc' }])
        }
      >
        <Plus size={16} /> Add sorting level
      </button>
      <div className="insSortNotes">{notes}</div>{' '}
      <div className="actions insSortActions">
        <button className="textLink" onClick={() => setDraft([initial])}>
          Reset
        </button>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          onClick={() => {
            apply(draft)
          }}
        >
          Apply
        </button>
      </div>
    </Modal>
  )
}
