import assert from 'node:assert/strict'
import test from 'node:test'
import { searchKey, studentLabel } from './student-identity.ts'

const alex = { id: 'a', name: 'Alex Lee', email: 'first@example.org' }
const alex2 = { id: 'b', name: '  ALEX   lee ', email: 'second@example.org' }

test('only a different student with the same normalized full name adds the email', () => {
  const other = { ...alex2, name: 'Alex Li' }
  assert.equal(studentLabel(alex, [alex, other]), alex.name)
  assert.equal(studentLabel({ ...alex }, [alex]), alex.name)
  assert.equal(studentLabel(alex, []), alex.name)
  const roster = Object.freeze([Object.freeze(alex2), Object.freeze(alex)])
  assert.equal(studentLabel(alex, roster), 'Alex Lee · first@example.org')
  assert.equal(studentLabel(alex2, roster), alex2.name + ' · second@example.org')
})

test('equivalent Unicode spellings and nonbreaking spaces disambiguate without changing names', () => {
  const first = { ...alex, name: 'Zoë Lee' }
  const second = { ...alex2, name: 'Zoe\u0308\u00a0Lee' }
  const roster = [first, second]
  assert.equal(studentLabel(first, roster), 'Zoë Lee · first@example.org')
  assert.equal(studentLabel(second, roster), second.name + ' · second@example.org')
})

test('search matches normalized name and email independently', () => {
  const search = searchKey(alex2.name + ' ' + alex2.email)
  assert.ok(search.includes(searchKey(' alex Lee  ')))
  assert.ok(search.includes(searchKey(' SECOND@EXAMPLE.ORG ')))
  assert.ok(!search.includes(searchKey(alex.email)))
})
