import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canKeepDraft } from './draft-recovery.ts'
import { savePlan, saveReminder } from './plan-actions.ts'
import { workspaceUpdate } from './workspace-update.ts'

const link = { studentId: 's', courseId: 'cs', taskId: 'exam' }
const create = { kind: 'study', studentId: 's', editor: 'reminder', saveId: 'new' }
const alert = { ...create, ...link, itemId: 'plan-a', saveId: 'plan-a' }
const session = { ...alert, editor: 'plan', itemId: 'a', saveId: 'a' }
const series = { ...session, following: true }
const at = (day) => new Date(Date.UTC(2027, 3, day, 15)).toISOString()

function fixture(role) {
  const data = {
    students: [{ id: 's', name: 'Learner', courseIds: ['cs', 'bio'] }],
    courses: [{ id: 'cs' }, { id: 'bio' }],
    tasks: [
      { id: 'exam', courseId: 'cs', due: at(8) },
      { id: 'quiz', courseId: 'bio', due: at(9) },
    ],
    completed: {},
    grades: [],
    plans: [],
    reminders: [],
    dismissed: [],
    emailEnabled: false,
  }
  if (role === 'instructor')
    data.students.push({ id: 'peer', name: 'Classmate', courseIds: ['cs'] })
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    const plan = {
      ...link,
      id,
      seriesId: 'review',
      title: id,
      start: at(i + 1),
      minutes: 30,
      done: id === 'c',
    }
    savePlan(data, plan, { at: plan.start, title: 'Review ' + id, read: false })
  }
  const profile = { role, studentId: role === 'student' ? 's' : '', expiresAt: Date.now() + 60000 }
  return { profile, version: 3, mail: [], data }
}

function changed(before, edit) {
  const fresh = structuredClone(before)
  fresh.version++
  edit(fresh.data, fresh)
  return fresh
}

for (const role of ['student', 'instructor']) {
  test(role + ' keeps an alert draft across an unrelated read and retries on fresh data', () => {
    const before = fixture(role)
    const fresh = changed(before, (d) => {
      d.reminders[1].read = true
      d.courses[1].room = 'Lab'
      d.tasks[1].title = 'New quiz name'
      d.mailTaskTitles = { quiz: ['Original title'] }
      if (role === 'instructor') d.students[1].name = 'Updated classmate'
    })
    for (const draft of [create, alert, session])
      assert.equal(canKeepDraft(draft, before, fresh), true)
    const retry = structuredClone(fresh.data)
    saveReminder(retry, {
      id: create.saveId,
      studentId: 's',
      at: at(7),
      read: false,
      title: 'Bring forms',
    })
    assert.deepEqual(retry.reminders.slice(0, -1), fresh.data.reminders)
    assert.equal(retry.reminders[1].read, true)
    assert.equal(canKeepDraft(create, before, { ...fresh, data: retry }), false)
  })

  test(role + ' ignores equivalent reordering and preserves unchanged reminder positions', () => {
    const before = fixture(role)
    const reverse = (row) => Object.fromEntries(Object.entries(row).reverse())
    const fresh = changed(before, (d) => {
      d.students[0].courseIds.reverse()
      for (const key of ['students', 'courses', 'tasks', 'plans', 'reminders'])
        d[key] = d[key].reverse().map(reverse)
    })
    for (const draft of [alert, series]) assert.equal(canKeepDraft(draft, before, fresh), true)
    const next = structuredClone(before.data)
    saveReminder(next, reverse(next.reminders[0]))
    assert.deepEqual(workspaceUpdate(before.data, next), {
      fields: { emailEnabled: false },
      grades: [],
    })
    saveReminder(next, { ...next.reminders[0], title: 'Retitled' })
    assert.equal(next.reminders[0].title, 'Retitled')
    assert.deepEqual(next.reminders.slice(1), before.data.reminders.slice(1))
  })

  test(role + ' protects both ends of a move, enrollment, identity and delivery', () => {
    const before = fixture(role)
    const move = { ...alert, courseId: 'bio', taskId: 'quiz' }
    assert.equal(
      canKeepDraft(
        move,
        before,
        changed(before, (d) => d.reminders.pop()),
      ),
      true,
    )
    for (const edit of [
      (d) => d.students[0].courseIds.shift(),
      (d) => (d.students[0].enrolledAt = { bio: at(1) }),
      (d) => (d.students[0].name = 'Different learner'),
      (d) => (d.courses[0].archived = true),
      (d) => (d.courses[1].section = '02'),
      (d) => (d.tasks[0].due = at(10)),
      (d) => d.tasks.pop(),
      (d) => (d.completed.s = ['exam']),
      (d) => d.grades.push({ studentId: 's', taskId: 'quiz', points: 0 }),
      (d) => (d.emailEnabled = true),
      (_, s) => s.mail.push({ status: 'queued' }),
      (_, s) => (s.profile.studentId = 'peer'),
    ])
      assert.equal(canKeepDraft(move, before, changed(before, edit)), false, String(edit))
  })

  test(
    role + ' guards changes to linked plans, reminders and following unfinished sessions',
    () => {
      const before = fixture(role)
      for (const edit of [
        (d) => (d.reminders[0].read = true),
        (d) => d.reminders.shift(),
        (d) => d.plans[0].minutes++,
        (d) => d.plans.shift(),
      ])
        for (const draft of [alert, session, series]) {
          assert.equal(canKeepDraft(draft, before, changed(before, edit)), false, String(edit))
        }
      for (const edit of [
        (d) => (d.reminders[1].title = 'New title'),
        (d) => (d.plans[1].start = at(5)),
        (d) => (d.plans[1].done = true),
        (d) => (d.plans[2].done = false),
      ]) {
        const fresh = changed(before, edit)
        assert.equal(canKeepDraft(session, before, fresh), true)
        assert.equal(canKeepDraft(series, before, fresh), false)
      }
      assert.equal(
        canKeepDraft(
          series,
          before,
          changed(before, (d) => d.plans[2].minutes++),
        ),
        true,
      )
    },
  )
}
