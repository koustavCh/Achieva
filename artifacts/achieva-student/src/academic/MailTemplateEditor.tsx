import { useState } from 'react'
import {
  defaultTemplate,
  templateStyles,
  noteLimit,
  renderReminder,
  validTemplate,
  type MailTemplate,
} from './mail-template'
import { Modal, useWorkspace } from './workspace'
import { reminderDetail, taskDeadline } from './task-details'
import { termLabel } from './course-identity'

export function MailTemplateEditor({
  close,
  exampleId,
}: {
  close: () => void
  exampleId?: string
}) {
  const { catalog, save, busy } = useWorkspace()
  const [template, setTemplate] = useState(catalog.mailTemplate ?? defaultTemplate)
  const original = catalog.mailTemplate ?? defaultTemplate
  const unchanged = original.style === template.style && original.note === template.note.trim()
  const courses = new Map(catalog.courses.filter((c) => !c.archived).map((c) => [c.id, c]))
  const tasks = catalog.tasks.filter((t) => courses.has(t.courseId))
  const [selected, select] = useState(exampleId)
  const task =
    tasks.find((t) => t.id === selected) ??
    tasks.find((t) => Date.parse(t.due) > Date.now()) ??
    tasks[0]
  const course = task && courses.get(task.courseId)
  const preview = renderReminder(
    course ?? { name: 'Sample course', code: 'BIO 101', section: '1' },
    task ?? { title: 'Practice quiz', kind: 'Quiz', due: '2030-05-01T18:00:00Z' },
    template,
    task ? reminderDetail(task, tasks) : '',
  )
  return (
    <Modal title="Email template" onClose={close} wide>
      <div className="sgDetail">
        <p>
          Applies to new reminders, previews and waiting messages across all courses. Saving this
          template sends no email.
        </p>
        <label className="field">
          Template
          <select
            data-initial-focus=""
            value={template.style}
            onChange={(e) =>
              setTemplate({ ...template, style: e.target.value as MailTemplate['style'] })
            }
          >
            {Object.entries(templateStyles).map(([key, style]) => (
              <option key={key} value={key}>
                {style.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Instructor note (optional)
          <textarea
            rows={3}
            value={template.note}
            maxLength={noteLimit}
            placeholder="For example, bring questions to office hours on Thursday."
            onChange={(e) => setTemplate({ ...template, note: e.target.value })}
          />
          <span className="mailHelp">
            Visible to every recipient. Leave out names, grades and other personal details.{' '}
            {template.note.length}/{noteLimit}
          </span>
        </label>
        {!validTemplate(template) && (
          <p role="alert">Please remove tabs or special control characters from the note.</p>
        )}
        {task ? (
          <label className="field">
            Preview with task
            <select value={task.id} onChange={(e) => select(e.target.value)}>
              {tasks.map((t) => {
                const c = courses.get(t.courseId)!
                return (
                  <option key={t.id} value={t.id}>
                    {c.code} · Section {c.section} · {termLabel(c)} · {t.title} · {taskDeadline(t)}
                    {reminderDetail(t, tasks)}
                  </option>
                )
              })}
            </select>
          </label>
        ) : (
          <strong>Example preview</strong>
        )}
        <article className="sgMessage">
          <strong>{preview.subject}</strong>
          <p>{preview.body}</p>
        </article>
        <div className="actions">
          <button className="textLink" onClick={() => setTemplate(defaultTemplate)}>
            Restore default
          </button>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || unchanged || !validTemplate(template)}
            onClick={async () => {
              if (
                await save((d) => {
                  d.mailTemplate = { ...template, note: template.note.trim() }
                }, 'Email template saved', { kind: 'record' })
              )
                close()
            }}
          >
            Save template
          </button>
        </div>
      </div>
    </Modal>
  )
}
