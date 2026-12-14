import { identityProblem, semesters, termLabel } from './course-identity'
import { useState } from 'react'
import { ChevronDown, Plus, Archive, ArchiveRestore, Pencil, Trash2 } from 'lucide-react'
import { id, type ClassMeeting, type Course } from './types'
import {
  localMeetingProblem,
  meetingDays,
  meetingProblem,
  meetingsForCourse,
} from './class-meetings'
import './class-meetings.css'
import { useWorkspace, Modal } from './workspace'
import { sectionDependencies, removeEmptyCourse } from './course-records'

export function CourseEditor({
  original,
  template,
  close,
  created,
}: {
  original?: Course
  template?: Course
  close: () => void
  created?: () => void
}) {
  const { save, catalog, ownerName, navigate, busy, setCourseId } = useWorkspace()
  const [item, setItem] = useState<Course>(
    () =>
      original ??
      (template
        ? { ...template, id: id(), section: '', archived: false, meetings: [] }
        : {
            id: id(),
            code: '',
            name: '',
            instructor: ownerName,
            room: '',
            section: '01',
            color: 'blue',
            semester: [
              'Spring',
              'Spring',
              'Spring',
              'Spring',
              'Summer',
              'Summer',
              'Summer',
              'Fall',
              'Fall',
              'Fall',
              'Fall',
              'Fall',
            ][new Date().getMonth()],
            year: new Date().getFullYear(),
          }),
  )
  const [error, setError] = useState('')
  const set = (v: Partial<Course>) => {
    setItem({ ...item, ...v })
    setError('')
  }
  const [open, setOpen] = useState(false)
  const meetings = meetingsForCourse(item)
  const defaultDay = Math.max(
    0,
    meetingDays.findIndex((_, day) => !meetings.some((m) => m.day === day)),
  )
  const changeMeeting = (index: number, change: Partial<ClassMeeting>) =>
    set({
      meetings: meetings.map((m, i) => (i === index ? { ...m, ...change } : m)),
    })
  const field = (
    k: 'code' | 'name' | 'instructor' | 'room' | 'section',
    label: string,
    hint: string,
    max = 120,
  ) => (
    <label className="field">
      {label}
      <input
        data-initial-focus={k === (template ? 'section' : 'code') ? '' : undefined}
        required
        maxLength={max}
        value={item[k]}
        placeholder={hint}
        onChange={(e) => set({ [k]: e.target.value })}
      />
    </label>
  )
  async function submit() {
    const record = {
      ...item,
      code: item.code.trim().replace(/\s+/g, ' ').toUpperCase(),
      section: item.section.trim(),
      name: item.name.trim(),
      instructor: item.instructor.trim(),
      room: item.room.trim(),
    }
    if ([record.code, record.name, record.section, record.instructor, record.room].some((v) => !v))
      return setError('Complete all course fields.')
    const issue = identityProblem(record, catalog.courses)
    if (issue) return setError(issue)
    const scheduleIssue =
      meetingProblem(record.meetings) ||
      (record.meetings !== original?.meetings && localMeetingProblem(record.meetings))
    if (scheduleIssue) {
      setOpen(true)
      return setError(scheduleIssue)
    }
    if (record.meetings)
      record.meetings = record.meetings.map((m) => ({ ...m, kind: m.kind.trim() }))
    if (
      await save(
        (d) => {
          if (original) d.courses = d.courses.map((c) => (c.id === record.id ? record : c))
          else d.courses.push(record)
        },
        original ? 'Course updated' : 'Course created',
        { kind: 'record' },
      )
    ) {
      close()
      if (!original) {
        created?.()
        setCourseId('all')
        navigate('/courses?course=' + encodeURIComponent(record.id))
      }
    }
  }
  return (
    <Modal
      title={original ? 'Edit course' : template ? 'Add section' : 'Add course'}
      onClose={close}
    >
      <form
        className="insForm"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="formGrid">
          {field('code', 'Course code', 'CS 301', 24)}
          {field('section', 'Section', '01', 24)}
        </div>
        {field('name', 'Course name', 'Algorithms')}
        <div className="formGrid">
          <label className="field">
            Semester
            <select
              value={item.semester ?? ''}
              onChange={(e) =>
                set({
                  semester: e.target.value || undefined,
                  year: e.target.value ? (item.year ?? new Date().getFullYear()) : undefined,
                })
              }
            >
              <option value="">Unassigned</option>
              {semesters.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Year
            <input
              type="number"
              disabled={!item.semester}
              required={!!item.semester}
              min={1900}
              max={2200}
              value={item.year ?? ''}
              placeholder="YYYY"
              onChange={(e) => set({ year: e.target.value ? Number(e.target.value) : undefined })}
            />
          </label>
        </div>
        {field('instructor', 'Instructor', 'Instructor name')}
        <div className="formGrid">
          {field('room', 'Location', 'Room or online')}
          <label className="field">
            Course color
            <select value={item.color} onChange={(e) => set({ color: e.target.value })}>
              {['blue', 'green', 'purple', 'pink', 'gold'].map((c) => (
                <option value={c} key={c}>
                  {c[0].toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <section className="classSchedule">
          <button
            type="button"
            className="classToggle"
            aria-label="Weekly class meetings"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span>Weekly class meetings</span>
            <span>
              {meetings.length || 'None'} <ChevronDown size={16} />
            </span>
          </button>
          {open && (
            <div className="classFields">
              <p className="insHelp">
                Meetings use the course location and repeat weekly in the student’s local time. Add
                dates to limit a meeting to the term. Save the course to apply changes.
              </p>
              {meetings.map((m, i) => (
                <fieldset key={i} className="classMeeting">
                  <legend>Meeting {i + 1}</legend>
                  <div className="formGrid">
                    <label className="field">
                      Meeting name
                      <input
                        value={m.kind}
                        required
                        maxLength={80}
                        placeholder="Lecture"
                        onChange={(e) => changeMeeting(i, { kind: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      Day
                      <select
                        value={m.day}
                        onChange={(e) => changeMeeting(i, { day: Number(e.target.value) })}
                      >
                        {meetingDays.map((name, index) => (
                          <option key={index} value={index}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="formGrid">
                    <label className="field">
                      Start time
                      <input
                        type="time"
                        required
                        value={m.start}
                        onChange={(e) => changeMeeting(i, { start: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      End time
                      <input
                        type="time"
                        required
                        value={m.end}
                        onChange={(e) => changeMeeting(i, { end: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="formGrid">
                    <label className="field">
                      From (optional)
                      <input
                        type="date"
                        value={m.from ?? ''}
                        onChange={(e) => changeMeeting(i, { from: e.target.value || undefined })}
                      />
                    </label>
                    <label className="field">
                      Until (optional)
                      <input
                        type="date"
                        value={m.until ?? ''}
                        onChange={(e) => changeMeeting(i, { until: e.target.value || undefined })}
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="acLink courseDanger"
                    aria-label={'Remove meeting ' + (i + 1)}
                    onClick={() => set({ meetings: meetings.filter((_, index) => index !== i) })}
                  >
                    <Trash2 size={15} /> Remove
                  </button>
                </fieldset>
              ))}
              <button
                type="button"
                className="acLink"
                onClick={() =>
                  set({
                    meetings: [
                      ...meetings,
                      {
                        kind: 'Lecture',
                        day: defaultDay,
                        start: '09:00',
                        end: '10:00',
                      },
                    ],
                  })
                }
              >
                <Plus size={16} /> Add meeting
              </button>
            </div>
          )}
        </section>
        <p className="insHelp">
          {original
            ? 'Updating these details keeps the roster, assessments and grades in place.'
            : 'Start with an empty section, then enroll students and add assessments.'}
        </p>
        {error && (
          <p role="alert" className="insWarning">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {original ? 'Save changes' : template ? 'Add section' : 'Add course'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function CourseActions({
  course,
  after,
}: {
  course: Course
  after: (archive: boolean) => void
}) {
  const { catalog, save, busy, navigate } = useWorkspace()
  const [action, set] = useState<'' | 'edit' | 'section' | 'archive' | 'restore' | 'delete'>('')
  const close = () => set('')
  const refs = sectionDependencies(catalog, course.id)
  const linked = Object.values(refs).some(Boolean)
  const deleting = action === 'delete',
    archiving = action === 'archive'
  const label = deleting ? 'Delete course' : archiving ? 'Archive course' : 'Restore course'
  const confirm = async () => {
    const ok = await save(
      (d) => {
        if (deleting) removeEmptyCourse(d, course.id)
        else {
          d.courses.find((c) => c.id === course.id)!.archived = archiving
          if (archiving && d.mailCourses?.includes(course.id)) {
            d.mailCourses = d.mailCourses.filter((id) => id !== course.id)
            if (!d.mailCourses.length) d.emailEnabled = false
          }
        }
      },
      deleting ? 'Course deleted' : archiving ? 'Course archived' : 'Course restored',
    )
    if (ok) {
      close()
      after(deleting ? !!course.archived : archiving)
      if (deleting) navigate('/courses')
    }
  }
  return (
    <div className="courseActions">
      {!course.archived && (
        <button className="acLink" onClick={() => set('edit')}>
          <Pencil size={15} />
          Edit course
        </button>
      )}
      {!course.archived && (
        <button className="acLink" onClick={() => set('section')}>
          <Plus size={16} />
          Add section
        </button>
      )}
      <button className="acLink" onClick={() => set(course.archived ? 'restore' : 'archive')}>
        {course.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
        {course.archived ? 'Restore course' : 'Archive course'}
      </button>
      <button className="acLink courseDanger" onClick={() => set('delete')}>
        <Trash2 size={15} />
        Delete course
      </button>
      {action === 'section' ? (
        <CourseEditor template={course} close={close} created={() => after(false)} />
      ) : action === 'edit' ? (
        <CourseEditor original={course} close={close} />
      ) : (
        action && (
          <Modal title={label + '?'} onClose={close}>
            <div className="insForm">
              <strong>
                {course.code} · {course.name} · Section {course.section} · {termLabel(course)}
              </strong>
              <p className="insHelp">
                {refs.students} enrolled · {refs.tasks} {refs.tasks === 1 ? 'task' : 'tasks'} ·{' '}
                {refs.plans} {refs.plans === 1 ? 'study plan' : 'study plans'} · {refs.reminders}{' '}
                {refs.reminders === 1 ? 'reminder' : 'reminders'}
              </p>
              <p className={deleting ? 'insWarning' : 'insHelp'}>
                {deleting
                  ? linked
                    ? 'Only an empty section can be deleted. Archive this course to keep all its records.'
                    : 'This permanently deletes the empty section. This cannot be undone.'
                  : archiving
                    ? 'Keep the full roster, grades and study records. This section will leave active dashboards, grading, risk checks and alerts. You can restore it under Archived courses. This also removes the section from any saved delivery selection.'
                    : catalog.mailCourses && !catalog.mailCourses.includes(course.id)
                      ? 'Risk checks and alerts will resume. To send emails for this section, select it again in Delivery settings.'
                      : 'This section will return to active course lists. Risk checks and alerts will resume. Automatic email can also resume if enabled.'}
              </p>
              <div className="actions">
                <button className="btn" onClick={close}>
                  {deleting && linked ? 'Close' : 'Cancel'}
                </button>
                {deleting && linked ? (
                  !course.archived && (
                    <button className="btn primary" onClick={() => set('archive')}>
                      Archive course
                    </button>
                  )
                ) : (
                  <button
                    className={'btn ' + (deleting ? 'danger' : 'primary')}
                    disabled={busy}
                    onClick={confirm}
                  >
                    {label}
                  </button>
                )}
              </div>
            </div>
          </Modal>
        )
      )}
    </div>
  )
}
