import { useId, useMemo, useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { ChevronDown, Search } from 'lucide-react'
import { searchKey } from './student-identity'
import { kinds } from './types'
import './grade-picker.css'

export function GradePopover({
  label,
  summary,
  compact,
  children,
}: {
  label: string
  summary: string
  compact?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const description = useId()
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="gpTrigger"
        aria-label={label}
        aria-describedby={description}
        title={summary}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span id={description} className={compact ? 'gpLong' : undefined}>
          {summary}
        </span>
        {compact && (
          <span aria-hidden="true" className="gpShort">
            {compact}
          </span>
        )}
        <ChevronDown size={16} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="gpMenu"
          aria-label={label}
          align="start"
          sideOffset={6}
          collisionPadding={10}
          onKeyDown={(event) => {
            if ((event.target as HTMLInputElement).type === 'date') return
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
            const options = Array.from(
              event.currentTarget.querySelectorAll<HTMLInputElement>('input:enabled'),
            )
            const current = options.indexOf(event.target as HTMLInputElement)
            if (current < 0) return
            event.preventDefault()
            options[current + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }}
        >
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

type Option = { id: string; name: string; detail: string; group?: string; keywords?: string }
type PickerProps = {
  kind: 'student' | 'task'
  options: Option[]
  selected: string[]
  change: (next: string[]) => void
}

export function GradePicker(props: PickerProps) {
  const { kind, options, selected } = props
  const available = useMemo(() => new Map(options.map((o) => [o.id, o])), [options])
  const unavailable = selected.filter((id) => !available.has(id)).length
  const single = selected.length === 1 ? available.get(selected[0]) : undefined
  const duplicate =
    single &&
    options.some((o) => o.id !== single.id && searchKey(o.name) === searchKey(single.name))
  const summary = !selected.length
    ? 'All ' + kind + 's'
    : single
      ? single.name + (duplicate ? ' · ' + single.detail : '')
      : selected.length +
        ' ' +
        kind +
        (selected.length === 1 ? '' : 's') +
        ' selected' +
        (unavailable ? ' · ' + unavailable + ' unavailable' : '')

  return (
    <GradePopover
      label={'Filter by ' + kind}
      summary={summary}
      compact={selected.length > 1 ? selected.length + ' ' + kind + 's' : undefined}
    >
      {(close) => <Choices {...props} close={close} available={available} />}
    </GradePopover>
  )
}

function Choices({
  kind,
  options,
  selected,
  change,
  available,
  close,
}: PickerProps & { available: Map<string, Option>; close: () => void }) {
  // The popover unmounts on dismissal. Only Apply commits a draft.
  const [draft, setDraft] = useState(() => new Set(selected))
  const [query, setQuery] = useState('')
  const needle = searchKey(query)
  const placeholder =
    kind === 'student' ? 'Search by name or email' : 'Search by task, type or course'
  const missing = [...draft].filter((id) => !available.has(id))
  const matching = useMemo(() => {
    // Sort against the applied selection, so rows stay still while clicking.
    const applied = new Set(selected)
    return options
      .filter(
        (o) =>
          !needle || searchKey([o.name, o.detail, o.group, o.keywords].join(' ')).includes(needle),
      )
      .sort((a, b) => Number(applied.has(b.id)) - Number(applied.has(a.id)))
  }, [options, selected, needle])
  const groups =
    kind === 'task'
      ? kinds
          .map((group) => ({ group, items: matching.filter((o) => o.group === group) }))
          .filter(({ items }) => items.length)
      : []

  function toggle(ids: string[], checked: boolean) {
    setDraft((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function bulk(label: string, items: Option[]) {
    const count = items.filter((o) => draft.has(o.id)).length
    return (
      <label className="gpOption gpBulk" key={label}>
        <input
          type="checkbox"
          ref={(el) => {
            if (el) el.indeterminate = count > 0 && count < items.length
          }}
          checked={items.length > 0 && count === items.length}
          disabled={!items.length}
          onChange={(e) =>
            toggle(
              items.map((o) => o.id),
              e.target.checked,
            )
          }
        />
        <span>
          {label} <small>({items.length})</small>
        </span>
      </label>
    )
  }

  return (
    <>
      <div className="gpHead">
        <div className="gpSearch">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            autoComplete="off"
            placeholder={kind === 'student' ? 'Name or email' : 'Task, type or course'}
            aria-label={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="gpCounts">
          {bulk('Select all matching', matching)}
          <span role="status">{draft.size ? draft.size + ' selected' : 'All ' + kind + 's'}</span>
        </div>
      </div>
      <div className="gpBody" key={needle}>
        {!!missing.length && (
          <div className="gpMissing">
            <span>
              {missing.length} selected {kind}
              {missing.length === 1 ? ' is' : 's are'} unavailable in this view.
            </span>
            <button type="button" className="gpClear" onClick={() => toggle(missing, false)}>
              Remove
            </button>
          </div>
        )}
        {!!groups.length && (
          <>
            <div className="gpSection">
              {needle ? 'Matching tasks by type' : 'All tasks by type'}
            </div>
            <div className="gpTypes">{groups.map(({ group, items }) => bulk(group, items))}</div>
            <div className="gpSection">Individual tasks</div>
          </>
        )}
        {!matching.length && (
          <p className="gpEmpty" role="status">
            No matching {kind}s.
          </p>
        )}
        {matching.map((o) => (
          <label className="gpOption" key={o.id}>
            <input
              type="checkbox"
              checked={draft.has(o.id)}
              onChange={(e) => toggle([o.id], e.target.checked)}
            />
            <span>
              <strong>{o.name}</strong>
              <small>{o.detail}</small>
            </span>
          </label>
        ))}
      </div>
      <div className="gpFoot">
        <button type="button" className="gpClear" onClick={() => setDraft(new Set())}>
          Clear selection
        </button>
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            change([...draft])
            close()
          }}
          disabled={!!missing.length && missing.length === draft.size}
        >
          Apply
        </button>
      </div>
    </>
  )
}
