import assert from 'node:assert/strict'
import test from 'node:test'
import { checkStudySave, isStudySave, matchesStudySave } from './study-save.ts'
import { workspaceUpdate } from './workspace-update.ts'

const due = 'due:A:quiz'
const reminder = {
  id: 'r',
  studentId: 'A',
  title: 'Read notes',
  at: '2027-05-04T09:00Z',
  read: false,
}
function attempt(role, edit) {
  const previous = {
    version: 7,
    profile: { role, studentId: role === 'student' ? 'A' : '', expiresAt: Date.now() + 60_000 },
    data: {
      students: role === 'student' ? [{ id: 'A' }] : [{ id: 'A' }, { id: 'B' }],
      courses: [{ id: 'C' }],
      tasks: [{ id: 'quiz', courseId: 'C', due: '2027-05-04T10:00Z' }],
      reminders: [reminder],
      plans: [{ id: 'p', studentId: 'A', title: 'Study', done: false }],
      grades: [],
      completed: { A: [] },
      dismissed: [],
      emailEnabled: false,
    },
    mail: [],
    emailConfigured: false,
  }
  const latest = structuredClone(previous)
  latest.version++
  edit(latest.data)
  return { previous, latest, changes: structuredClone(workspaceUpdate(previous.data, latest.data)) }
}

function assertReadsOnly(fetch, count) {
  assert.equal(fetch.mock.callCount(), count)
  for (const {
    arguments: [url, options],
  } of fetch.mock.calls) {
    assert.equal(url, '/api/state')
    assert.equal(options.method ?? 'GET', 'GET')
    assert.equal(options.body, undefined)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.headers['X-Achieva-Profile'], 'tab-grant')
  }
}

for (const role of ['student', 'instructor']) {
  test(
    role + ' confirms interrupted alert and planner saves with one authenticated read each',
    async (t) => {
      const fetch = t.mock.method(globalThis, 'fetch', async () => Response.error())
      const actions = [
        (d) => d.reminders.push({ ...reminder, id: 'new' }),
        (d) => (d.reminders[0].title = 'Bring notes'),
        (d) => d.reminders.pop(),
        (d) => (d.reminders[0].read = true),
        (d) => d.dismissed.push(due),
        (d) => {
          d.dismissed.push(due)
          d.reminders[0].read = true
        },
        (d) => d.completed.A.push('quiz'),
        (d) => (d.plans[0].done = true),
      ]
      for (const edit of actions) {
        const { previous, changes, latest } = attempt(role, edit)
        if (latest.data.plans[0].done) latest.data.plans[0].completedAt = '2027-05-04T08:00Z'
        fetch.mock.mockImplementationOnce(async () => Response.json(latest))
        assert.deepEqual(await checkStudySave('tab-grant', previous, changes), latest)
      }
      assertReadsOnly(fetch, actions.length)
    },
  )

  test(role + ' rejects a partial bulk read, competing changes and another grant', () => {
    const { previous, changes, latest } = attempt(role, (d) => {
      d.dismissed.push(due)
      d.reminders[0].read = true
    })
    assert.equal(matchesStudySave(previous, changes, latest), true)
    for (const alter of [
      (s) => s.version--,
      (s) => s.version++,
      (s) => s.data.dismissed.pop(),
      (s) => (s.data.reminders[0].read = false),
      (s) => (s.data.reminders[0].title = 'Someone else edited this'),
      (s) => s.data.tasks.pop(),
      (s) => s.data.students.pop(),
      (s) => (s.profile.role = role === 'student' ? 'instructor' : 'student'),
      (s) => (s.profile.studentId = 'B'),
      (s) => s.profile.expiresAt++,
    ]) {
      const altered = structuredClone(latest)
      alter(altered)
      assert.equal(matchesStudySave(previous, changes, altered), false, String(alter))
    }
    previous.profile.expiresAt = latest.profile.expiresAt = Date.now() - 1
    assert.equal(matchesStudySave(previous, changes, latest), false)
  })
}

test('unknown results and expired grants never trigger a second write', async (t) => {
  const { previous, changes, latest } = attempt('student', (d) => d.reminders.pop())
  const replies = [
    [() => Promise.reject(Error('offline')), undefined],
    [() => new Response('{'), undefined],
    [() => new Response(null, { status: 503 }), undefined],
    [() => Response.json(previous), undefined],
    [() => Response.json({ ...latest, mail: [{ id: 'private' }] }), undefined],
    [() => new Response(null, { status: 401 }), 401],
    [() => new Response(null, { status: 403 }), 403],
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.error())
  for (const [reply, expected] of replies) {
    fetch.mock.mockImplementationOnce(reply)
    assert.equal(await checkStudySave('tab-grant', previous, changes), expected)
  }
  assertReadsOnly(fetch, replies.length)
})

test('recovery excludes unrelated instructor changes even alongside a study edit', () => {
  const { changes } = attempt('instructor', (d) => d.reminders.pop())
  assert.equal(isStudySave({ ...changes, grades: [['A', 'quiz', 0]] }), false)
  assert.equal(isStudySave({ ...changes, fields: { ...changes.fields, mailManual: true } }), false)
  assert.equal(isStudySave({ fields: { emailEnabled: true }, grades: [] }), false)
})
