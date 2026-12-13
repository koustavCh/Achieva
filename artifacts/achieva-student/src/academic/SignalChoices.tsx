import { useState } from 'react'
import { GradePopover } from './GradePicker'

type Props<T extends string> = {
  label: 'Task type' | 'Task status' | 'Delivery status'
  options: readonly T[]
  selected: T[]
  change: (next: T[]) => void
}
const name = (s: string) => (s === 'Open' ? 'Open tasks' : s)
const all = (label: string) =>
  label === 'Task type'
    ? 'All task types'
    : label === 'Delivery status'
      ? 'All statuses'
      : 'All tasks'
export function SignalChoices<T extends string>(props: Props<T>) {
  const { label, selected, options } = props
  const noun = label === 'Task type' ? 'types' : 'statuses'
  const summary =
    !selected.length || selected.length === options.length
      ? all(label)
      : selected.length === 1
        ? name(selected[0])
        : selected.length + ' ' + noun + ' selected'
  return (
    <GradePopover
      label={label}
      summary={summary}
      compact={
        selected.length > 1 && selected.length < options.length
          ? selected.length + ' ' + noun
          : undefined
      }
    >
      {(close) => <Options {...props} close={close} />}
    </GradePopover>
  )
}
function Options<T extends string>({
  label,
  options,
  selected,
  change,
  close,
}: Props<T> & { close: () => void }) {
  const [draft, setDraft] = useState(selected)
  const unrestricted = !draft.length || draft.length === options.length
  return (
    <>
      <div className="gpBody">
        <div className="gpSection">{label}</div>
        <button
          type="button"
          className="sgAll"
          aria-pressed={unrestricted}
          onClick={() => setDraft([])}
        >
          {all(label)}
          {unrestricted && <span aria-hidden>✓</span>}
        </button>
        {options.map((o) => (
          <label key={o} className="gpOption">
            <input
              type="checkbox"
              checked={draft.includes(o)}
              onChange={(e) =>
                setDraft(e.target.checked ? [...draft, o] : draft.filter((k) => k !== o))
              }
            />
            <span>{name(o)}</span>
          </label>
        ))}
        <p className="gpStatusHelp">
          Choose one or more. An empty selection includes every{' '}
          {label === 'Task type' ? 'type' : 'status'}.
        </p>
      </div>
      <div className="gpFoot">
        <button className="gpClear" type="button" onClick={() => setDraft([])}>
          Clear selection
        </button>
        <button className="btn" type="button" onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          type="button"
          onClick={() => {
            change(unrestricted ? [] : options.filter((o) => draft.includes(o)))
            close()
          }}
        >
          Apply
        </button>
      </div>
    </>
  )
}
