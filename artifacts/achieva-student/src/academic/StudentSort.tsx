import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, SlidersHorizontal, X } from 'lucide-react'
import { Modal } from './workspace'
import type { SortLevel, SortField } from './roster'

const fields: Record<SortField, [string, string, string]> = {
  name: ['Name', 'A–Z', 'Z–A'],
  year: ['Academic year', 'Ascending', 'Descending'],
  average: ['Average grade', 'Lowest first', 'Highest first'],
  risk: ['Risk probability', 'Lowest first', 'Highest first'],
  courses: ['Enrolled courses', 'Fewest first', 'Most first'],
  ungraded: ['Ungraded assessments', 'Fewest first', 'Most first'],
}
const keys = Object.keys(fields) as SortField[]
const quick: { label: string; level: SortLevel }[] = [
  { label: 'Name A–Z', level: { field: 'name', direction: 'asc' } },
  { label: 'Year', level: { field: 'year', direction: 'asc' } },
  { label: 'Lowest average', level: { field: 'average', direction: 'asc' } },
  { label: 'Highest average', level: { field: 'average', direction: 'desc' } },
]
export type SortChoice = { advanced: boolean; levels: SortLevel[] }
export const defaultSort: SortChoice = { advanced: false, levels: [quick[0].level] }
export function readSort(): SortChoice {
  try {
    const choice = JSON.parse(sessionStorage.getItem('ach-student-sort') || 'null')
    const levels: unknown = choice?.levels
    if (
      Array.isArray(levels) &&
      levels.length > 0 &&
      levels.length <= keys.length &&
      levels.every((l) => keys.includes(l?.field) && ['asc', 'desc'].includes(l.direction)) &&
      new Set(levels.map((l) => l.field)).size === levels.length
    ) {
      if (choice.advanced === true) return { advanced: true, levels }
      if (
        levels.length === 1 &&
        quick.some((q) => q.level.field === levels[0].field && q.level.direction === levels[0].direction)
      )
        return { advanced: false, levels }
    }
  } catch {
    /* Use the default ordering when browser preferences are unavailable. */
  }
  return defaultSort
}

export function StudentSort({
  choice,
  onChange,
}: {
  choice: SortChoice
  onChange: (next: SortChoice) => void
}) {
  const [draft, setDraft] = useState<SortLevel[] | null>(null)
  const value = choice.advanced
    ? 'current'
    : String(
        quick.findIndex(
          (q) =>
            q.level.field === choice.levels[0].field && q.level.direction === choice.levels[0].direction,
        ),
      )
  const edit = () => setDraft(choice.levels)
  const close = () => setDraft(null)
  const commit = (next: SortChoice) => {
    try {
      sessionStorage.setItem('ach-student-sort', JSON.stringify(next))
    } catch {
      /* Sorting also works without storage. */
    }
    onChange(next)
    close()
  }
  function move(i: number, by: number) {
    if (!draft) return
    const next = [...draft]
    next.splice(i + by, 0, ...next.splice(i, 1))
    setDraft(next)
  }
  return (
    <>
      <select
        aria-label="Sort students"
        value={value}
        onChange={(e) => {
          const key = e.target.value
          if (key === 'advanced' || key === 'current') edit()
          else commit({ advanced: false, levels: [quick[Number(key)].level] })
        }}
      >
        {quick.map((q, i) => (
          <option key={q.label} value={i}>
            {q.label}
          </option>
        ))}
        {choice.advanced && (
          <option value="current" disabled>
            Custom order
          </option>
        )}
        <option value="advanced">Advanced sorting…</option>
      </select>
      {choice.advanced && (
        <div className="insSortSummary">
          <button className="insSortEdit" onClick={edit} aria-label="Edit advanced sorting">
            <SlidersHorizontal size={15} />
            {choice.levels
              .map((l) => fields[l.field][0] + (l.direction === 'asc' ? ' ↑' : ' ↓'))
              .join('  ·  ')}
          </button>
          <button className="insLink" onClick={() => commit(defaultSort)}>
            Reset sorting
          </button>
        </div>
      )}
      {draft && (
        <Modal title="Advanced sorting" onClose={close} wide>
          <p className="insSortHint">
            Sort by the first field, then use each following field to break ties.
          </p>
          <div className="insSortLevels">
            {draft.map(({ field, direction }, i) => {
              const update = (value: SortLevel) =>
                setDraft(draft.map((v, index) => (index === i ? value : v)))
              return (
                <div className="insSortLevel" key={i} role="group" aria-label={'Priority ' + (i + 1)}>
                  <div className="insPriority">{i + 1}</div>
                  <label className="field">
                    {i === 0 ? 'Sort by' : 'Then by'}
                    <select
                      aria-label={'Sort field ' + (i + 1)}
                      value={field}
                      onChange={(e) => update({ field: e.target.value as SortField, direction: 'asc' })}
                    >
                      {keys.map((k) => (
                        <option
                          value={k}
                          key={k}
                          disabled={k !== field && draft.some((l) => l.field === k)}
                        >
                          {fields[k][0]}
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
                        update({ field, direction: e.target.value as SortLevel['direction'] })
                      }
                    >
                      <option value="asc">{fields[field][1]}</option>
                      <option value="desc">{fields[field][2]}</option>
                    </select>
                  </label>
                  <div className="insSortTools">
                    <button
                      className="insTool"
                      aria-label={'Move level ' + (i + 1) + ' up'}
                      title="Move up"
                      onClick={() => move(i, -1)}
                      disabled={!i}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      className="insTool"
                      aria-label={'Move level ' + (i + 1) + ' down'}
                      title="Move down"
                      onClick={() => move(i, 1)}
                      disabled={i === draft.length - 1}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      className="insTool insRed"
                      aria-label={'Remove level ' + (i + 1)}
                      title="Remove level"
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
            disabled={draft.length === keys.length}
            onClick={() => {
              const field = keys.find((k) => !draft.some((l) => l.field === k))
              if (field) setDraft([...draft, { field, direction: 'asc' }])
            }}
          >
            <Plus size={16} /> Add sorting level
          </button>
          <div className="insSortNotes">
            {draft.some((l) => l.field === 'risk') && (
              <p>Risk uses each student’s highest estimate for an open task in the selected courses.</p>
            )}
            {draft.some((l) => l.field === 'courses') && (
              <p>Course count includes all of a student’s enrollments.</p>
            )}
            {draft.some((l) => l.field === 'ungraded') && (
              <p>
                Ungraded assessments include all assigned tasks without a recorded grade in the selected
                courses.
              </p>
            )}
            {draft.some((l) => l.field === 'average' || l.field === 'risk') && (
              <p>Missing grades or risk estimates sort last within each group.</p>
            )}
          </div>
          <div className="actions insSortActions">
            <button className="textLink" onClick={() => setDraft(defaultSort.levels)}>
              Reset
            </button>
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn primary" onClick={() => commit({ advanced: true, levels: draft })}>
              Apply
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
