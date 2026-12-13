import assert from 'node:assert/strict'
import test from 'node:test'
import { bulkSelection, selectedIds, toggleSelection } from './bulk-selection.ts'

test('a corrected, removed or re-entered score cannot inherit a prior deletion check', () => {
  const original = bulkSelection(7, ['student-a/quiz', 'student-b/quiz'])
  for (const version of [8, 9]) {
    assert.equal(selectedIds(original, version).size, 0)
    const next = toggleSelection(original, version, 'student-a/quiz')
    assert.deepEqual([...selectedIds(next, version)], ['student-a/quiz'])
  }
})

test('roster selection survives paging and sorting but cannot return after a remote edit', () => {
  const selected = toggleSelection(bulkSelection(3, ['a']), 3, 'b')
  const visible = (version, rows) => rows.filter((id) => selectedIds(selected, version).has(id))
  assert.deepEqual(visible(3, ['b', 'a']), ['b', 'a'])
  assert.deepEqual(visible(3, ['a']), ['a'])
  assert.deepEqual(visible(4, ['b']), [])
  assert.deepEqual(visible(5, ['a', 'b']), [])
  assert.deepEqual([...toggleSelection(selected, 3, 'a').ids], ['b'])
  assert.deepEqual(visible(3, ['a', 'b']), ['a', 'b'])
})
