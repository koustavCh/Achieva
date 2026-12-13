// Node >=24. Every provider request is intercepted, including error cases.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier.startsWith('.') && !specifier.endsWith('.ts') ? specifier + '.ts' : specifier,
      context,
    )
  },
})
const { listInbound, getInbound } = await import('./inbound.ts')
const { Problem } = await import('./validation.ts')
hooks.deregister()

const key = 'mock-key'
const mailbox = 'alerts@notify.example.com'
const id = '2a8f5fdd-fd9b-43a6-b3fd-b28486b95868'
const other = '52928e1e-1c5b-4600-bbce-c952b2853301'
const receivedAt = '2026-12-01T12:00:00.000Z'
const item = {
  id,
  from: '"Doe, Jo" <jo+school@example.edu>',
  to: ['Achieva <ALERTS@notify.example.com>'],
  cc: ['private@example.com'],
  bcc: ['private@example.com'],
  reply_to: [],
  subject: 'Office hours',
  created_at: receivedAt,
  text: 'When?\r\nThanks.',
  html: '<i>unused</i>',
  attachments: [{ filename: 'Hours.pdf', size: 2048, download_url: 'private' }],
  raw: { download_url: 'private' },
  headers: {
    'X-Private': 'private',
    'Message-Id': '<original@example.com>',
    REFERENCES: '<root@provider.example> <original@example.com>',
  },
}
const row = {
  id,
  from: 'Doe, Jo',
  fromAddress: 'jo+school@example.edu',
  receivedAt,
  subject: 'Office hours',
  attachmentCount: 1,
}
const page = (data, has_more = false) => ({ object: 'list', data, has_more })
const read = () => getInbound(key, mailbox, id)
const problem = (status) => (error) =>
  error instanceof Problem && error.status === status && !/private|mock-key/.test(error.message)

test('list scopes and paginates without exposing other email IDs, CCs, headers or attachments', async (t) => {
  const hidden = { ...item, id: other, to: ['other@notify.example.com'], cc: [mailbox] }
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(page([item, hidden], true)),
  )
  assert.deepEqual(await listInbound(key, mailbox), { messages: [row], next: id })
  const [url, init] = mock.mock.calls[0].arguments
  assert.equal(
    String(url),
    'https://api.resend.com/emails/receiving?to=alerts%40notify.example.com&limit=25',
  )
  assert.equal(init.headers.Authorization, 'Bearer mock-key')
  assert.equal(init.redirect, 'manual')
  assert.ok(init.signal instanceof AbortSignal)
  mock.mock.mockImplementation(async () => Response.json(page([hidden])))
  assert.deepEqual(await listInbound(key, mailbox, id), { messages: [], next: null })
  assert.equal(new URL(mock.mock.calls[1].arguments[0]).searchParams.get('after'), id)
  mock.mock.mockImplementation(async () => Response.json(page([item], true)))
  await assert.rejects(listInbound(key, mailbox, id), problem(502))
})

test('detail projects plain text, one address, attachment metadata and thread headers only', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(item))
  assert.deepEqual(await read(), {
    ...row,
    text: 'When?\nThanks.',
    truncated: false,
    attachments: [{ name: 'Hours.pdf', size: 2048 }],
    replyTo: row.fromAddress,
    messageId: '<original@example.com>',
    references: '<root@provider.example>',
  })
  assert.equal(
    mock.mock.calls[0].arguments[0],
    'https://api.resend.com/emails/receiving/' + id + '?html_format=cid',
  )
})

test('rejects cross-mailbox, CC-only, spoofed display name or mismatched detail IDs', async (t) => {
  let data
  t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  for (const change of [
    { id: other },
    { to: [] },
    { to: undefined },
    { to: ['other@notify.example.com'], cc: [mailbox], bcc: [mailbox] },
    { to: [mailbox + '.other.com'] },
    { to: ['"' + mailbox + '" <other@notify.example.com>'] },
    { to: [mailbox + ', other@example.org'] },
  ]) {
    data = { ...item, ...change }
    await assert.rejects(read(), problem(404))
  }
})

test('rejects unsafe route or cursor input before contacting the provider', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(item))
  for (const bad of ['', '../emails', id + '?test=1', id + '#', id + '\n', id.slice(1)]) {
    await assert.rejects(getInbound(key, mailbox, bad), problem(400))
    await assert.rejects(listInbound(key, mailbox, bad), problem(400))
  }
  await assert.rejects(listInbound(key, ''), problem(503))
  assert.equal(mock.mock.callCount(), 0)
})

test('accepts single Reply-To, rejects ambiguous, unsafe or self recipients and thread injection', async (t) => {
  let data
  t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  const chosen = 'office@example.edu'
  const header = 'Office <' + chosen + '>'
  for (const change of [
    { reply_to: [chosen] },
    { reply_to: header },
    { headers: { 'Reply-To': header } },
    { headers: { 'REPLY-TO': header }, reply_to: [chosen] },
  ]) {
    data = { ...item, ...change }
    assert.equal((await read()).replyTo, chosen)
  }
  for (const change of [
    { from: 'unknown' },
    { from: 'one@example.com, ' + header },
    { reply_to: ['bad'] },
    { reply_to: ['two@example.com', chosen] },
    { reply_to: ['a@example.com, ' + header] },
    { reply_to: [chosen + '\nCc: private@example.com'] },
    { reply_to: [mailbox.toUpperCase()] },
    { headers: { 'Reply-To': chosen, 'reply-to': chosen } },
    { reply_to: [chosen], headers: { 'reply-to': 'other@example.org' } },
  ]) {
    data = { ...item, ...change }
    assert.equal((await read()).replyTo, null)
  }
  data = {
    ...item,
    subject: 'Hello\r\nBcc: private',
    message_id: '<safe@example.org>\r\nBcc: private',
  }
  const message = await read()
  assert.doesNotMatch(message.subject, /[\r\n]/)
  assert.equal(message.messageId, '')
  assert.equal(message.references, '')
  data = {
    ...item,
    message_id: '<valid@example.org>',
    headers: { references: '<ok@example.org> bogus' },
  }
  assert.equal((await read()).references, '')
})

test('HTML-only fallback converts text and entities without loading links or active elements', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      ...item,
      text: null,
      html:
        '<head><title>private</title></head><style>secret</style><p>Test &amp; &#x41; &#66;<br>next</p>' +
        '<script>alert(1)</script><img src="https://private" onerror="bad()"><a href="https://private">Here</a>',
    }),
  )
  assert.equal((await read()).text, 'Test & A B\nnext\nHere')
  assert.equal(mock.mock.callCount(), 1)
})

test('bounds message text, attachment metadata and provider response stream', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      ...item,
      text: 'x'.repeat(100_000),
      attachments: Array(51).fill({ size: -1, filename: '\u202efile' }),
    }),
  )
  const message = await read()
  assert.equal(message.text.length, 64000)
  assert.equal(message.truncated, true)
  assert.equal(message.attachmentCount, 51)
  assert.equal(message.attachments.length, 50)
  assert.deepEqual(message.attachments[0], { name: 'file', size: null })
  mock.mock.mockImplementation(
    async () => new Response('tiny', { headers: { 'content-length': '9999999' } }),
  )
  await assert.rejects(read(), problem(413))
  mock.mock.mockImplementation(async () =>
    Response.json({ ...item, text: 'x'.repeat(2 * 1024 * 1024) }),
  )
  await assert.rejects(read(), problem(413))
})

test('redirects, permission failures, timeouts and malformed data never expose provider diagnostics', async (t) => {
  let respond
  const mock = t.mock.method(globalThis, 'fetch', async () => respond())
  for (const [status, expected] of [
    [302, 502],
    [401, 503],
    [403, 503],
    [404, 404],
    [429, 429],
    [500, 502],
  ]) {
    respond = () => new Response('private', { status, headers: { Location: 'https://private' } })
    await assert.rejects(read(), problem(expected))
  }
  assert.equal(mock.mock.callCount(), 6)
  respond = () => {
    throw new DOMException('private', 'TimeoutError')
  }
  await assert.rejects(read(), problem(504))
  respond = () => {
    throw new Error('private')
  }
  await assert.rejects(read(), problem(502))
  for (const bad of ['private', 'null', '{}', '{"data":[]}']) {
    respond = () => new Response(bad)
    await assert.rejects(listInbound(key, mailbox), problem(502))
  }
})
