import assert from 'node:assert/strict'
import test from 'node:test'
import { hasEmailConsent, validEmail, normalizedEmail } from './student-email.ts'

test('roster accepts tagged and dotted addresses with valid domain labels', () => {
  for (const address of [
    "o'brien+labs@cs-1.example.edu",
    'first.last@example.org',
    'A_b+c@A.edu',
    'a'.repeat(64) + '@test.edu',
  ])
    assert.equal(validEmail(address), true, address)
})

test('missing parts, consecutive or outside dots, invalid domains and unsafe lengths fail', () => {
  for (const address of [
    null,
    12,
    'student..one@fixture.school',
    'end.@x.org',
    '.start@x.org',
    'two@x@test.edu',
    'space here@site.edu',
    'first@domain',
    'x@-site.org',
    'x@site-.org',
    'x@site..org',
    'x@y.edu\n',
    'x:y@test.edu',
    'x@' + 'a'.repeat(64) + '.edu',
    'a'.repeat(65) + '@test.edu',
    'a@' + ('p'.repeat(63) + '.').repeat(4) + 'edu',
  ])
    assert.equal(validEmail(address), false, String(address))
})

test('consent stays with the normalized address, including an edit followed by undo', () => {
  const original = 'student+1@example.edu'
  assert.equal(normalizedEmail(' Student+1@EXAMPLE.EDU '), original)
  for (const [email, expected] of [
    ['Student+1@EXAMPLE.EDU', true],
    ['student+2@example.edu', false],
    ['student+1@', false],
    [original, true],
  ])
    assert.equal(hasEmailConsent(original, email), expected)
  assert.equal(hasEmailConsent('', original), false)
  assert.equal(hasEmailConsent('x..y@site.edu', 'x..y@site.edu'), false)
})
