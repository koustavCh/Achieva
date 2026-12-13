import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryCounts, openHighRisks } from './mail-policy.ts'
import { renderReminder, templateStyles } from './mail-template.ts'
import { workspaceUpdate } from './workspace-update.ts'

test('reminders use the raw cutoff and retire completed tasks or any grade, including zero', () => {
  const data = {
    grades: [{ studentId: 'a', taskId: 'zero', points: 0 }],
    completed: { a: ['completed'] },
  }
  const levels = [
    ['below', 0.5999999999999999],
    ['equal', 0.6],
    ['above', 0.6000000000000001],
    ['zero', 0.9],
    ['completed', 0.9],
    ['missing', NaN],
  ]
  const risks = levels.map(([taskId, probability]) => ({ studentId: 'a', taskId, probability }))
  assert.deepEqual(
    openHighRisks(data, risks).map((r) => r.taskId),
    ['equal', 'above'],
  )
})
test('all templates include the exact section and task plus a UTC deadline, even across midnight', () => {
  const course = { name: 'Biology', code: 'BIO 115', section: '02', semester: 'Fall', year: 2026 }
  const task = { title: 'Cell signaling', kind: 'Quiz', due: '2026-12-31T21:00:00-05:00' }
  for (const style of Object.keys(templateStyles)) {
    const { subject, body } = renderReminder(course, task, {
      style,
      note: '  Ask about office hours.  ',
    })
    assert.doesNotMatch(subject, /BIO|Biology|Cell signaling/)
    for (const expected of [
      'BIO 115 · Biology · Section 02 · Fall 2026',
      'Cell signaling (Quiz)',
      '01 Jan 2027 02:00:00 UTC',
      'Ask about office hours.',
      'illustrative model',
      'contact your instructor',
    ])
      assert.ok(body.includes(expected))
  }
})
test('delivery preferences persist independently of list filters and support explicitly clearing scope', () => {
  const base = { grades: [], emailEnabled: false, mailCourses: ['a'] }
  const after = {
    ...base,
    mailCourses: [],
    mailManual: true,
    mailTemplate: { style: 'support', note: 'Questions welcome.' },
  }
  assert.deepEqual(workspaceUpdate(base, after).fields, {
    mailCourses: [],
    mailManual: true,
    mailTemplate: after.mailTemplate,
    emailEnabled: false,
  })
})

test('archived-only enrollments retain consent but cannot count toward delivery', () => {
  const active = { id: 'a' },
    archived = { id: 'b', archived: true }
  const student = {
    id: 'learner',
    email: 'inbox@fixture.school',
    emailOptIn: true,
    courseIds: ['b'],
  }
  const roster = [student]
  assert.deepEqual(deliveryCounts(roster, [active, archived]), { optedIn: 1, eligible: 0 })
  assert.deepEqual(deliveryCounts(roster, [active]), { optedIn: 1, eligible: 0 })
  assert.deepEqual(deliveryCounts(roster, []), { optedIn: 1, eligible: 0 })
  const restored = { ...archived, archived: false }
  assert.deepEqual(deliveryCounts(roster, [active, restored]), { optedIn: 1, eligible: 1 })
  assert.deepEqual(deliveryCounts(roster, [active]), { optedIn: 1, eligible: 0 })
})

test('eligible recipients count once across selected sections and require a valid active enrollment', () => {
  const courseA = { id: 'a' },
    courseB = { id: 'b' },
    old = { id: 'old', archived: true }
  const base = {
    id: 'one',
    emailOptIn: true,
    email: 'one@fixture.school',
    courseIds: ['a', 'b', 'old'],
  }
  const people = [
    base,
    { ...base, id: 'two', email: 'two@fixture.school', courseIds: ['a'] },
    { ...base, id: 'three', courseIds: [] },
    { ...base, id: 'four', courseIds: ['old'] },
    { ...base, id: 'five', emailOptIn: false },
    { ...base, id: 'six', demo: true },
    { ...base, id: 'seven', email: 'test@example.org' },
  ]
  assert.deepEqual(deliveryCounts(people, [courseA, courseB, old]), { optedIn: 6, eligible: 2 })
  assert.deepEqual(deliveryCounts(people, [courseB]), { optedIn: 6, eligible: 1 })
  assert.deepEqual(deliveryCounts(people, [old]), { optedIn: 6, eligible: 0 })
})
