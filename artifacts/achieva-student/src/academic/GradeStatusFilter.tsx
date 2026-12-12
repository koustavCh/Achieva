import { useState } from 'react'
import { GradePopover } from './GradePicker'
import { grading, deadlines, type GradeStatus } from './grade-filters'

type Props = { selected: GradeStatus[]; change: (next: GradeStatus[]) => void }
export function GradeStatusFilter(props: Props) {
  const { selected } = props
  const summary = !selected.length
    ? 'All statuses'
    : selected.length === 1
      ? selected[0]
      : selected.length + ' statuses selected'
  return (
    <GradePopover
      label="Grade status"
      summary={summary}
      compact={selected.length > 1 ? selected.length + ' statuses' : undefined}
    >
      {(close) => <StatusChoices {...props} close={close} />}
    </GradePopover>
  )
}

function StatusChoices({ selected, change, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState(selected)
  function group(title: string, values: readonly GradeStatus[]) {
    return (
      <div role="group" aria-label={title}>
        <div className="gpSection">{title}</div>
        {values.map((name) => (
          <label className="gpOption" key={name}>
            <input
              type="checkbox"
              checked={draft.includes(name)}
              onChange={(e) =>
                setDraft(e.target.checked ? [...draft, name] : draft.filter((s) => s !== name))
              }
            />
            <span>{name}</span>
          </label>
        ))}
      </div>
    )
  }
  return (
    <>
      <div className="gpBody">
        {group('Grading status', grading)}
        {group('Deadline status', deadlines)}
        <p className="gpStatusHelp">
          Select one or more options in either group. A grade must match both groups when you use
          both.
        </p>
        <p className="gpStatusHelp">
          Due today covers the rest of today. Upcoming starts tomorrow.
        </p>
      </div>
      <div className="gpFoot">
        <button type="button" className="gpClear" onClick={() => setDraft([])}>
          Clear selection
        </button>
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            change(draft)
            close()
          }}
        >
          Apply
        </button>
      </div>
    </>
  )
}
