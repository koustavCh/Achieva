import { useState } from 'react'
import { UserRoundPlus } from 'lucide-react'
import { Modal, useWorkspace } from './workspace'
import { termLabel } from './course-identity'
import { searchKey, studentLabel } from './student-identity'
import { changeEnrollment } from './enrollment'
import type { Course } from './types'

export function SectionRoster({ course, filtered }: { course: Course; filtered: boolean }) {
  const { data, save, busy, navigate, setCourseId } = useWorkspace()
  const [visible, setVisible] = useState(false)
  const [q, search] = useState('')
  const [changes, select] = useState<string[]>([])
  const [review, confirm] = useState(false)
  const [past, include] = useState(false)
  const [ack, agree] = useState(false)
  const [group, groupBy] = useState('all')
  const cid = course.id
  const enrolled = data.students.filter((s) => s.courseIds.includes(cid))
  const pending = new Set(changes)
  const roster = data.students.filter((s) => pending.has(s.id))
  const added = roster.filter((s) => !s.courseIds.includes(cid))
  const removed = roster.filter((s) => s.courseIds.includes(cid))
  const removedIds = new Set(removed.map((s) => s.id))
  const tasks = data.tasks.filter((t) => t.courseId === cid)
  const taskIds = new Set(tasks.map((t) => t.id))
  const grades = data.grades.filter(
    (g) => removedIds.has(g.studentId) && taskIds.has(g.taskId),
  ).length
  const matches = data.students
    .filter(
      (s) =>
        (group === 'all' || (group === 'enrolled') === s.courseIds.includes(cid)) &&
        searchKey([s.name, s.email, s.year].join(' ')).includes(searchKey(q)),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  function clear() {
    setVisible(false)
    search('')
    select([])
    confirm(false)
    agree(false)
    include(false)
    groupBy('all')
  }
  async function submit() {
    if (!changes.length || (removed.length && !ack)) return
    const ok = await save(
      (d) =>
        changeEnrollment(
          d,
          cid,
          added.map((s) => s.id),
          [...removedIds],
          past,
          new Date().toISOString(),
        ),
      'Section roster updated',
    )
    if (ok) clear()
  }
  return (
    <>
      <button className="acLink" onClick={() => setVisible(true)}>
        <UserRoundPlus size={16} />
        Manage enrollment
      </button>
      {visible && (
        <Modal title={review ? 'Review enrollment' : 'Manage enrollment'} onClose={clear} wide>
          <div className="insForm">
            <div>
              <strong>
                {course.code} · {course.name}
              </strong>
              <p className="insHelp">
                Section {course.section}
                {course.semester ? ' · ' + termLabel(course) : ''} · {enrolled.length} enrolled
              </p>
              {filtered && (
                <p className="insHelp">
                  This editor shows the full roster. The page outside uses your enrollment filter.
                </p>
              )}
            </div>
            {review ? (
              <>
                {added.length > 0 && (
                  <div>
                    <strong>Enroll ({added.length})</strong>
                    <p>{added.map((s) => studentLabel(s, data.students)).join(', ')}</p>
                    <p className="insHelp">
                      {past
                        ? 'Include all tasks, including earlier deadlines.'
                        : 'Only tasks due at or after enrollment will be assigned.'}
                    </p>
                  </div>
                )}
                {data.emailEnabled && added.length > 0 && (
                  <p className="insWarning">
                    Eligible students who opted in may receive risk emails after enrollment.
                  </p>
                )}
                {removed.length > 0 && (
                  <div className="insWarning">
                    <strong>Remove from this section ({removed.length})</strong>
                    <p>{removed.map((s) => studentLabel(s, data.students)).join(', ')}</p>
                    <p>
                      This permanently removes {grades} {grades === 1 ? 'grade' : 'grades'}, task
                      progress, study plans, course alerts, favorites and study circle memberships
                      in this section. Reminders linked to its tasks or plans are removed too.
                      Other sections and personal reminders without a course are kept.
                    </p>
                    <label className="insCheck">
                      <input
                        type="checkbox"
                        checked={ack}
                        onChange={(e) => agree(e.target.checked)}
                      />
                      I understand that these section records will be deleted.
                    </label>
                  </div>
                )}
                <div className="actions">
                  <button className="btn" onClick={clear}>
                    Cancel
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      confirm(false)
                      agree(false)
                    }}
                  >
                    Back
                  </button>
                  <button
                    className={'btn ' + (removed.length ? 'danger' : 'primary')}
                    onClick={submit}
                    disabled={busy || (!!removed.length && !ack)}
                  >
                    Save enrollment
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="formGrid">
                  <label className="field">
                    Find a student
                    <input
                      type="search"
                      value={q}
                      placeholder="Name, email or year"
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Enrollment
                    <select value={group} onChange={(e) => groupBy(e.target.value)}>
                      <option value="all">All students</option>
                      <option value="enrolled">Enrolled</option>
                      <option value="available">Not enrolled</option>
                    </select>
                  </label>
                </div>
                <p className="insHelp">
                  Check a student to enroll them. Uncheck to remove them from this section.
                </p>
                <div className="crRoster">
                  {!matches.length && <p className="insHelp">No matching students.</p>}
                  {matches.map((s) => {
                    const current = s.courseIds.includes(cid)
                    const locked = current && s.courseIds.length === 1
                    return (
                      <label className="insCheck" key={s.id}>
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={current !== pending.has(s.id)}
                          onChange={() => {
                            const deselecting = pending.has(s.id)
                            if (!current && deselecting && added.length === 1) include(false)
                            select(
                              deselecting ? changes.filter((k) => k !== s.id) : [...changes, s.id],
                            )
                          }}
                        />
                        <span>
                          <b>{s.name}</b>
                          <small>
                            {s.email} · {s.year}
                          </small>
                          {locked && (
                            <small>
                              Enroll in another section before removing this enrollment.
                            </small>
                          )}
                        </span>
                        {pending.has(s.id) && <strong>{current ? 'Remove' : 'Enroll'}</strong>}
                      </label>
                    )
                  })}
                </div>
                {added.length > 0 && (
                  <label className="insCheck">
                    <input
                      type="checkbox"
                      checked={past}
                      onChange={(e) => include(e.target.checked)}
                    />
                    Include tasks due before enrollment for new students (
                    {tasks.filter((t) => Date.parse(t.due) < Date.now()).length} past)
                  </label>
                )}
                {!changes.length && (
                  <button
                    className="insLink"
                    onClick={() => {
                      clear()
                      setCourseId(cid)
                      navigate('/students?new=1')
                    }}
                  >
                    Add a new student to this section
                  </button>
                )}
                <div className="acSpread">
                  <span className="insHelp" role="status">
                    {added.length} to enroll · {removed.length} to remove
                  </span>
                  <div className="actions">
                    <button className="btn" onClick={clear}>
                      Cancel
                    </button>
                    <button
                      className="btn primary"
                      disabled={!changes.length}
                      onClick={() => confirm(true)}
                    >
                      Review changes
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
