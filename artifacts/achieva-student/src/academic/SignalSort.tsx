import { useState } from 'react'
import { SortLevels } from './SortLevels'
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
  return (
    <>
      <select
        value={custom ? 'current' : value}
        aria-label="Sort signals"
        title={summary}
        onChange={(e) => {
          const key = e.target.value
          if (key === 'advanced')
            setDraft(
              custom
                ? value
                : [signalPresets[value === 'Deadline urgency' ? 'Highest risk' : value]],
            )
          else if (key === 'reset') commit('Highest risk')
          else if (key !== 'current') commit(parseSignalOrder(key, personal))
        }}
      >
        {Object.keys(signalPresets).map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
        {personal && <option value="Deadline urgency">Deadline urgency</option>}
        {custom && (
          <option value="current" disabled>
            Custom order
          </option>
        )}
        <option value="advanced">Advanced sorting…</option>
        {custom && <option value="reset">Reset sorting</option>}
      </select>
      {draft && (
        <SortLevels<SignalField>
          draft={draft}
          setDraft={setDraft}
          fields={fields}
          labels={signalFields}
          initial={signalPresets['Highest risk']}
          descending="risk"
          close={close}
          hint={
            openFirst
              ? 'Open first is on. These priorities apply separately to open work and then to all other tasks.'
              : 'These priorities apply to the entire list.'
          }
          notes={
            <>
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
            </>
          }
          apply={(draft) => {
            const preset = Object.entries(signalPresets).find(
              ([, level]) =>
                draft.length === 1 &&
                level.field === draft[0].field &&
                level.direction === draft[0].direction,
            )
            commit(preset ? parseSignalOrder(preset[0]) : draft)
          }}
        />
      )}
    </>
  )
}
