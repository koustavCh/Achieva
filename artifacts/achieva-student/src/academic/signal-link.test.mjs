import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unrestricted } from './course-scope.ts'
import { signalId, signalLink } from './signal-link.ts'

const ari = { id: 's:1', courseIds: ['cs', 'bio'], enrolledAt: { cs: '2026-12-01T09:00:00Z' } }
const cam = { id: 's:2', courseIds: ['cs'] }
const quiz = { id: 'quiz', courseId: 'cs', due: '2026-12-01T09:00:00Z' }
const lab = { id: 'lab', courseId: 'bio', due: quiz.due }
const prior = { id: 'prior', courseId: 'cs', due: '2026-11-30T09:00:00Z' }
const data = { students: [ari, cam], tasks: [quiz, lab, prior] }
const either = { ids: ['cs', 'bio'], match: 'any' }
const both = { ...either, match: 'all' }
const check = (search, { scope = unrestricted, focus = '', self, workspace = data } = {}) => {
  const params = new URLSearchParams(search)
  return signalLink(
    workspace,
    scope,
    signalId(params, 'student'),
    signalId(params, 'task'),
    focus,
    self,
  )
}

test('a removed or ambiguous risk link never falls back to the full list', () => {
  for (const key of ['student', 'task']) {
    const valid = key === 'student' ? 's%3A1' : 'quiz'
    const url = key + '=' + valid
    const workspace = { ...data, [key + 's']: data[key + 's'].slice(1) }
    assert.equal(check(url).blocked, null)
    const deleted = check(url, { workspace })
    assert.equal(deleted.blocked, key)
    assert.equal(deleted.outside, false)
    for (const search of [key + '=', url + '&' + key + '=bad', key + '=%', key + '=unknown']) {
      assert.equal(check(search).blocked, key)
    }
  }
})

test('risk links respect a student’s effective enrollment and keep the surviving restriction', () => {
  const link = check('student=s:1&task=prior')
  assert.equal(link.blocked, 'task')
  assert.equal(link.student, ari)
  assert.equal(link.outside, false)
  assert.equal(check('student=s:1&task=quiz').blocked, null)
  assert.equal(check('student=s:2&task=lab').blocked, 'task')
  assert.equal(check('student=deleted&task=quiz').blocked, 'student')
  assert.equal(check('task=quiz').task, quiz)
  assert.equal(check('student=s:1').student, ari)
  assert.equal(check('level=High').blocked, null)
})

test('a course mismatch is recoverable without dropping the linked person or task', () => {
  for (const [query, scope, focus, name] of [
    ['student=s:2', both, '', 'student'],
    ['student=s:2', either, 'bio', 'student'],
    ['task=lab', either, 'cs', 'task'],
    ['task=lab', { ids: ['cs'], match: 'any' }, '', 'task'],
  ]) {
    const link = check(query, { scope, focus })
    assert.equal(link.blocked, name)
    assert.equal(link.outside, true)
    assert.equal(check(query, { scope: either }).blocked, null)
  }
  assert.equal(check('student=s:1&task=lab', { scope: both }).blocked, null)
})

test('student view does not follow links to other people or their tasks', () => {
  const view = { self: cam }
  assert.equal(check('student=s:1', view).blocked, 'student')
  assert.equal(check('student=s:1', view).student, undefined)
  assert.equal(check('task=lab', view).blocked, 'task')
  assert.equal(check('task=lab', view).task, undefined)
  assert.equal(check('student=s:2&task=quiz', view).blocked, null)
  assert.equal(check('task=prior', { self: ari }).blocked, 'task')
})
