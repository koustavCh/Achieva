import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openHighRisks } from './mail-policy.ts'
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
