import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSubmission, hasUnconfirmed, withReceipt } from './inbox-thread.ts'

const message = { id: 'one', read: true, replies: [], pending: [] }
const attempt = { requestId: 'original', to: 'receiver@example.org', body: 'Test reply' }
const accepted = { ...attempt, sentAt: '2026-10-05T13:00:00Z' }
const another = { ...accepted, requestId: 'another', body: 'Different message' }

test('a refreshed pending reply survives draft cancellation and a separate receipt', async () => {
  const saved = { ...message, pending: [attempt] }
  const thread = await checkSubmission(message, attempt.requestId, async () => saved)
  assert.equal(hasUnconfirmed(thread), true)
  const updated = withReceipt(thread, another)
  assert.deepEqual(updated.pending, [attempt])
  assert.equal(hasUnconfirmed(updated), true)
  const resolved = withReceipt(updated, accepted)
  assert.equal(hasUnconfirmed(resolved), false)
  assert.deepEqual(resolved.replies, [another, accepted])
  assert.deepEqual(thread, saved)
})

test('an interrupted response can recover a receipt without resending', async () => {
  const saved = { ...message, replies: [accepted] }
  let reads = 0
  const thread = await checkSubmission(
    { ...message, pending: [attempt] },
    attempt.requestId,
    async () => {
      reads++
      return saved
    },
  )
  assert.equal(reads, 1)
  assert.deepEqual(thread.replies, [accepted])
  assert.equal(hasUnconfirmed(thread), false)
})

test('a failed read or wrong thread keeps an independent warning without inventing a retry deadline', async () => {
  const offline = async () => {
    throw Error('Offline')
  }
  const lost = await checkSubmission(message, attempt.requestId, offline)
  assert.equal(hasUnconfirmed(lost), true)
  assert.deepEqual(lost.pending, [])
  const unchanged = await checkSubmission(lost, attempt.requestId, async () => ({
    ...message,
    id: 'other',
    replies: [accepted],
  }))
  assert.deepEqual(unchanged, lost)
  const followUp = withReceipt(unchanged, another)
  assert.equal(hasUnconfirmed(followUp), true)
  assert.equal(hasUnconfirmed(withReceipt(followUp, accepted)), false)
})
