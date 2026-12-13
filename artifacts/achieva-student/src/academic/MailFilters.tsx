import { dateLabel } from './types'
import { useState } from 'react'
import { GradePicker, GradePopover } from './GradePicker'
import { SignalChoices } from './SignalChoices'
import { CourseFilter } from './CourseFilter'
import { SortLevels } from './SortLevels'
import { signalTaskLabels } from './signal-task-labels'
import { useWorkspace } from './workspace'
import {
  receiptCourse,
  mailFields,
  mailPresets,
  mailLabels,
  type MailLevel,
  type MailOrder,
  type MailFilters,
  type MailRow,
} from './mail-list'
import './emails.css'

export function MailPickers({
  rows,
  filters,
  update,
}: {
  rows: MailRow[]
  filters: MailFilters
  update: (patch: Partial<MailFilters>) => void
}) {
  const { data } = useWorkspace()
  const taskLabel = signalTaskLabels(data.tasks, data.courses)
  const students = new Map<string, { id: string; name: string; detail: string }>()
  const tasks = new Map<
    string,
    { id: string; name: string; detail: string; group: string; keywords?: string }
  >()
  for (const { m, who, task, course } of rows) {
    students.set(m.studentId, {
      id: m.studentId,
      name: who?.name ?? 'Former student',
      detail: who?.email ?? m.to,
    })
    if (task && !tasks.has(task.id)) {
      const label =
        m.status === 'sent' && course
          ? { course: receiptCourse(course), due: dateLabel(task.due) + (m.snapshot?.detail ?? '') }
          : taskLabel(task)
      tasks.set(task.id, {
        id: task.id,
        name: task.title,
        group: task.kind,
        keywords: course?.name,
        detail: [label.course, task.kind, label.due].join(' · '),
      })
    }
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, undefined, { numeric: true })
  return (
    <>
      <CourseFilter className="sgCourseFilter" />
      <GradePicker
        kind="student"
        options={[...students.values()].sort(byName)}
        selected={filters.students}
        change={(students) => update({ students })}
      />
      <GradePicker
        kind="task"
        options={[...tasks.values()].sort(byName)}
        selected={filters.tasks}
        change={(tasks) => update({ tasks })}
      />
      <SignalChoices
        label="Delivery status"
        options={Object.values(mailLabels)}
        selected={filters.statuses}
        change={(statuses) => update({ statuses })}
      />
      <GradePopover
        label="Filter by creation date"
        summary={
          filters.from && filters.through
            ? filters.from + ' – ' + filters.through
            : filters.from
              ? 'From ' + filters.from
              : filters.through
                ? 'Through ' + filters.through
                : 'All dates'
        }
        compact={filters.from && filters.through ? 'Date range' : undefined}
      >
        {(close) => <DateRange initial={filters} update={update} close={close} />}
      </GradePopover>
    </>
  )
}

function DateRange({
  initial,
  update,
  close,
}: {
  initial: MailFilters
  update: (patch: Partial<MailFilters>) => void
  close: () => void
}) {
  const [from, setFrom] = useState(initial.from)
  const [through, setThrough] = useState(initial.through)
  const invalid = !!from && !!through && through < from
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid) {
          update({ from, through })
          close()
        }
      }}
    >
      <div className="gpBody mailDates">
        <strong>Created date</strong>
        <label className="field">
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          Through
          <input type="date" value={through} onChange={(e) => setThrough(e.target.value)} />
        </label>
        {invalid ? (
          <p role="alert">End date must be on or after the start date.</p>
        ) : (
          <span>Includes both dates in your local time.</span>
        )}
      </div>
      <div className="gpFoot">
        <button
          className="gpClear"
          type="button"
          onClick={() => {
            setFrom('')
            setThrough('')
          }}
        >
          Clear dates
        </button>
        <button className="btn" type="button" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={invalid}>
          Apply
        </button>
      </div>
    </form>
  )
}

export function MailSort({
  value,
  change,
}: {
  value: MailOrder
  change: (value: MailOrder) => void
}) {
  const [draft, setDraft] = useState<MailLevel[] | null>(null)
  const fields = Object.keys(mailFields) as MailLevel['field'][]
  const presets = Object.keys(mailPresets) as (keyof typeof mailPresets)[]
  const description = Array.isArray(value)
    ? value
        .map(
          ({ field, direction }) =>
            mailFields[field][0] + ' · ' + mailFields[field][direction === 'asc' ? 1 : 2],
        )
        .join(', ')
    : value
  return (
    <div className="sgOrder">
      <select
        aria-label="Sort emails"
        title={description}
        value={Array.isArray(value) ? 'custom' : value}
        onChange={(e) => {
          const next = e.target.value
          if (next === 'advanced') setDraft(Array.isArray(value) ? value : [mailPresets[value]])
          else change(next === 'reset' ? 'Newest first' : (next as keyof typeof mailPresets))
        }}
      >
        {presets.map((k) => (
          <option key={k}>{k}</option>
        ))}
        {Array.isArray(value) && (
          <option disabled value="custom">
            Custom order
          </option>
        )}
        <option value="advanced">Advanced sorting…</option>
        {Array.isArray(value) && <option value="reset">Reset sorting</option>}
      </select>
      {draft && (
        <SortLevels<MailLevel['field']>
          fields={fields}
          labels={mailFields}
          draft={draft}
          setDraft={setDraft}
          initial={mailPresets['Newest first']}
          descending="created"
          hint="Sort matching reminders in priority order."
          notes={
            <p>
              Delivery status sorts alphabetically. Remaining ties use newest first unless you
              already chose Created.
            </p>
          }
          close={() => setDraft(null)}
          apply={(levels) => {
            const preset = presets.find(
              (k) =>
                levels.length === 1 &&
                mailPresets[k].field === levels[0].field &&
                mailPresets[k].direction === levels[0].direction,
            )
            change(preset ?? levels)
            setDraft(null)
          }}
        />
      )}
    </div>
  )
}
