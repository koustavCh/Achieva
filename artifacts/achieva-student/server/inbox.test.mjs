// End-to-end server boundary with real profile grants, migrated SQLite and intercepted mail.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { localDatabase, migrateLocal } from './local-db.mjs'

const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, ctx)
  },
})
const { handleApi } = await import('./api.ts')
const { openProfile } = await import('./profiles.ts')
// The deployment build injects static assets. Only its request guards are needed here.
globalThis.__ACHIEVA_FILES__ = {}
const { default: worker } = await import('./worker.ts')
delete globalThis.__ACHIEVA_FILES__
hooks.deregister()

const key = 're_' + 'x'.repeat(30)
const wrapKey = Buffer.alloc(32, 17).toString('base64')
const mailbox = 'alerts@notify.example.org'
const sender = 'learner@example.edu'
const to = 'alternate@example.edu'
const id = '02ed0f61-de5e-4003-816b-43a1544c4823'
const thread = 'inbox/' + id
const requestId = '3a7f930c-cd7e-4a6a-809f-3248548eab11'
const reply = { to, requestId, body: 'Thank you for the update.\nSee you in class.' }
const messageId = '<fixture-message@example.edu>'
const reference = '<earlier@example.org>'

async function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  migrateLocal(db)
  const env = {
    DB: localDatabase(db),
    ACHIEVA_INBOX_OWNER: 'owner',
    RESEND_API_KEY: 'send-fixture',
    RESEND_INBOX_API_KEY: 'read-fixture',
    ALERT_FROM: 'Achieva <' + mailbox + '>',
  }
  const instructor = await openProfile(env.DB, 'owner', 'instructor', '')
  const learner = await openProfile(env.DB, 'owner', 'student', 'st-01')
  const visitor = await openProfile(env.DB, 'visitor', 'instructor', '')
  const message = {
    id,
    created_at: '2026-10-02T12:00:00.000Z',
    from: 'Student <' + sender + '>',
    reply_to: [to],
    to: [mailbox],
    cc: ['another@example.edu'],
    subject: 'Re: Practice session',
    text: 'A private question for the instructor.',
    html: '<b>private HTML</b>',
    message_id: messageId,
    headers: { References: reference, 'X-Secret': 'internal-header' },
    attachments: [],
  }
  const provider = {
    message,
    reads: [],
    sends: [],
    more: false,
    readStatus: 200,
    sendStatus: 200,
    receipt: 'fixture-receipt',
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init)
    const parsed = new URL(request.url)
    if (parsed.origin === 'https://api.resend.com' && request.method === 'GET') {
      provider.reads.push(request)
      if (provider.readStatus !== 200)
        return Response.json({ error: 'internal-diagnostics' }, { status: provider.readStatus })
      if (parsed.pathname === '/emails/receiving')
        return Response.json({ data: [message], has_more: provider.more })
      if (parsed.pathname === '/emails/receiving/' + id) return Response.json(message)
    }
    if (request.url === 'https://api.resend.com/emails' && request.method === 'POST') {
      provider.sends.push({ headers: request.headers, data: await request.json() })
      return Response.json(
        provider.sendStatus === 200 ? { id: provider.receipt } : { error: 'internal-diagnostics' },
        { status: provider.sendStatus },
      )
    }
    throw new Error('Unexpected provider request')
  })

  async function api(
    path,
    status = 200,
    { owner = 'owner', token = instructor.token, method, body } = {},
  ) {
    const request = new Request('https://test.invalid/api/' + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        'X-Achieva-Profile': token,
        'X-Achieva-Client': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const response = await handleApi(request, env, owner, 'Test owner')
    const result = await response.json()
    assert.ok(!JSON.stringify(result).includes(key))
    assert.ok(!JSON.stringify(result).includes(wrapKey))
    assert.equal(response.status, status, path + ': ' + (result.error ?? response.status))
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.doesNotMatch(
      JSON.stringify(result),
      /internal-diagnostics|internal-header|private HTML|read-fixture|send-fixture/,
    )
    if (status >= 400) assert.deepEqual(Object.keys(result), ['error'])
    return result
  }

  const send = (body = reply, status = 200) => api(thread + '/reply', status, { body })
  return { api, provider, env, instructor, learner, visitor, send, db }
}

test('all inbox routes require a valid instructor grant belonging to the mailbox owner', async (t) => {
  const { api, learner, visitor, provider } = await setup(t)
  for (const [path, body] of [
    ['inbox'],
    ['inbox/connection'],
    ['inbox/connect', { key }],
    [thread],
    [thread + '/read', {}],
    [thread + '/reply', reply],
  ]) {
    await api(path, 401, { token: '', body })
    await api(path, 403, { token: learner.token, body })
    await api(path, 403, { owner: 'visitor', token: visitor.token, body })
  }
  assert.equal(provider.reads.length + provider.sends.length, 0)
})

test('cross-site posts, missing identity and revoked sessions cannot send replies', async (t) => {
  const { api, env, instructor, provider, send } = await setup(t)
  for (const [patch, status] of [
    [{ 'oai-authenticated-user-id': '' }, 401],
    [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    [{ Origin: 'https://other.invalid' }, 403],
    [{ 'Content-Type': 'text/plain' }, 403],
    [{ 'X-Achieva-Client': '' }, 403],
  ]) {
    const request = new Request('https://test.invalid/api/' + thread + '/reply', {
      method: 'POST',
      body: JSON.stringify(reply),
      headers: {
        'oai-authenticated-user-id': 'owner',
        'X-Achieva-Client': '1',
        'X-Achieva-Profile': instructor.token,
        'Content-Type': 'application/json',
        ...patch,
      },
    })
    assert.equal((await worker.fetch(request, env)).status, status)
  }
  await api('logout', 200, { body: {} })
  await send(reply, 401)
  assert.equal(provider.reads.length + provider.sends.length, 0)
})

test('inbox pagination is scoped to the configured address, with separate read credentials', async (t) => {
  const { api, provider } = await setup(t)
  provider.more = true
  const first = await api('inbox')
  assert.equal(first.mailbox, mailbox)
  assert.equal(first.next, id)
  assert.equal(first.messages[0].id, id)
  assert.equal(first.messages[0].text, undefined)
  provider.more = false
  assert.equal((await api('inbox?after=' + first.next)).next, null)
  assert.equal(new URL(provider.reads[1].url).searchParams.get('after'), id)
  for (const request of provider.reads) {
    assert.equal(new URL(request.url).searchParams.get('to'), mailbox)
    assert.equal(request.headers.get('authorization'), 'Bearer read-fixture')
  }
  assert.equal(provider.sends.length, 0)
})

test('opening, reading and replying preserve the workspace version, grades and reminder queue', async (t) => {
  const { api, provider, db, send, learner } = await setup(t)
  const before = await api('state')
  assert.equal(before.data.emailEnabled, false)
  const snapshot = () => db.prepare('SELECT * FROM workspaces WHERE owner_id = ?').get('owner')
  const stored = snapshot()
  const initial = await api(thread)
  assert.equal(initial.replyTo, to)
  assert.equal(initial.text, provider.message.text)
  assert.equal(initial.messageId, undefined)
  assert.equal(initial.references, undefined)
  assert.deepEqual(initial.replies, [])
  assert.ok(!(await api('inbox')).messages[0].read)
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await api(thread + '/read', 200, { body: {} }), { ok: true })
  assert.equal((await api('inbox')).messages[0].read, true)
  assert.equal(provider.sends.length, 0)
  const sent = await send()
  assert.ok(Number.isFinite(Date.parse(sent.sentAt)))
  assert.deepEqual(sent, { ...reply, sentAt: sent.sentAt })
  assert.deepEqual((await api(thread)).replies, [sent])
  assert.equal((await api('inbox')).messages[0].replied, true)
  assert.deepEqual(snapshot(), stored)
  for (const state of [await api('state'), await api('state', 200, { token: learner.token })]) {
    assert.equal(state.version, before.version)
    assert.ok(!JSON.stringify(state).includes(reply.body.slice(0, 20)))
    assert.ok(!JSON.stringify(state).includes(provider.message.text))
  }
  assert.equal(provider.sends.length, 1)
})

test('manual replies use the reviewed address, plain text, one subject prefix and original thread identifiers', async (t) => {
  const { send, provider } = await setup(t)
  const sent = await send()
  assert.deepEqual(await send(), sent)
  await send({ ...reply, body: 'Another message with the same key' }, 409)
  assert.equal(provider.sends.length, 1)
  const [{ headers, data }] = provider.sends
  assert.equal(headers.get('authorization'), 'Bearer send-fixture')
  assert.ok(headers.get('idempotency-key'))
  assert.deepEqual(data.to, [to])
  assert.equal(data.from, 'Achieva <' + mailbox + '>')
  assert.equal(data.subject, 'Re: Practice session')
  assert.equal(data.text, reply.body)
  assert.equal(data.html, undefined)
  assert.equal(data.cc, undefined)
  assert.equal(data.bcc, undefined)
  assert.deepEqual(data.headers, {
    'In-Reply-To': messageId,
    References: reference + ' ' + messageId,
  })
})

test('malformed replies, extra fields and changed or ambiguous destinations fail before sending', async (t) => {
  const { send, provider, api } = await setup(t)
  await api(thread + '/reply', 405)
  for (const patch of [
    { to: sender },
    { to: mailbox },
    { to: to + '\r\nBcc: other@example.org' },
    { body: '  \n ' },
    { body: 'x'.repeat(5001) },
    { body: [] },
    { requestId: 'invalid' },
    { bcc: ['other@example.org'] },
    { from: sender },
  ])
    await send({ ...reply, ...patch }, 422)
  assert.equal((await api(thread)).replyTo, to)
  provider.message.reply_to = [sender]
  await send(reply, 422)
  provider.message.reply_to = [sender, to]
  assert.equal((await api(thread)).replyTo, null)
  await send(reply, 422)
  assert.equal(provider.sends.length, 0)
})

test('even a known message ID cannot expose or reply to another mailbox', async (t) => {
  const { api, send, provider } = await setup(t)
  provider.message.to = ['different@example.org']
  assert.deepEqual((await api('inbox')).messages, [])
  await api(thread, 404)
  await send(reply, 404)
  assert.equal(provider.sends.length, 0)
})

test('failed or unconfirmed replies never appear sent and retries reuse one provider key', async (t) => {
  const { api, send, provider } = await setup(t)
  provider.sendStatus = 503
  await send(reply, 502)
  assert.deepEqual((await api(thread)).replies, [])
  provider.sendStatus = 200
  provider.receipt = ''
  await send(reply, 502)
  assert.ok(!(await api('inbox')).messages[0].replied)
  provider.receipt = 'accepted'
  const sent = await send()
  assert.deepEqual((await api(thread)).replies, [sent])
  const keys = provider.sends.map((s) => s.headers.get('idempotency-key'))
  assert.equal(keys.length, 3)
  assert.ok(keys[0] && keys.every((key) => key === keys[0]))
})

test('provider read errors preserve reminder access and reveal no provider diagnostics', async (t) => {
  const { api, provider, send } = await setup(t)
  provider.readStatus = 403
  await api('inbox', 503)
  await send(reply, 503)
  provider.readStatus = 429
  await api(thread, 429)
  assert.equal((await api('state')).emailConfigured, true)
  assert.equal(provider.sends.length, 0)
})

test('a mailbox change keeps the previous read state and replies private', async (t) => {
  const { api, env, send, provider } = await setup(t)
  await api(thread + '/read', 200, { body: {} })
  const sent = await send()
  const original = env.ALERT_FROM
  const alternate = 'other@notify.example.org'
  env.ALERT_FROM = alternate
  provider.message.to = [alternate]
  const row = (await api('inbox')).messages[0]
  assert.ok(!row.read && !row.replied)
  assert.deepEqual((await api(thread)).replies, [])
  env.ALERT_FROM = original
  provider.message.to = [mailbox]
  assert.deepEqual((await api(thread)).replies, [sent])
  assert.equal(provider.sends.length, 1)
})

test('owner can connect once, with an encrypted read key isolated from outgoing mail', async (t) => {
  const { api, env, db, provider, send } = await setup(t)
  delete env.RESEND_INBOX_API_KEY
  env.ACHIEVA_INBOX_WRAP_KEY = wrapKey
  const connection = () => api('inbox/connection')
  const connect = (status, value = key) => api('inbox/connect', status, { body: { key: value } })
  assert.deepEqual(await connection(), { connected: false })
  await connect(422, 'invalid-key')
  assert.equal(provider.reads.length, 0)
  provider.readStatus = 403
  await connect(503)
  assert.deepEqual(await connection(), { connected: false })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_connections').get().n, 0)
  provider.readStatus = 200
  assert.deepEqual(await connect(200), { ok: true })
  assert.deepEqual(await connection(), { connected: true })
  await connect(409, 're_' + 'y'.repeat(30))
  const stored = db.prepare('SELECT * FROM inbox_connections').get()
  assert.equal(stored.owner_id, 'owner')
  assert.equal(stored.mailbox, mailbox)
  assert.ok(stored.nonce && stored.ciphertext)
  assert.ok(!JSON.stringify(stored).includes(key))
  assert.ok(!JSON.stringify(stored).includes(wrapKey))
  assert.equal((await api('inbox')).messages[0].id, id)
  assert.equal((await api(thread)).replyTo, to)
  assert.equal(provider.sends.length, 0)
  await send()
  assert.equal(provider.sends[0].headers.get('authorization'), 'Bearer send-fixture')
  for (const read of provider.reads)
    assert.equal(read.headers.get('authorization'), 'Bearer ' + key)
})

test('an invalid wrapping key cannot decrypt, send, or expose provider details', async (t) => {
  const { api, env, provider, send } = await setup(t)
  delete env.RESEND_INBOX_API_KEY
  env.ACHIEVA_INBOX_WRAP_KEY = wrapKey
  await api('inbox/connect', 200, { body: { key } })
  const reads = provider.reads.length
  env.ACHIEVA_INBOX_WRAP_KEY = Buffer.alloc(32, 13).toString('base64')
  await api('inbox', 503)
  await send(reply, 503)
  assert.equal(provider.reads.length, reads)
  assert.equal(provider.sends.length, 0)
  assert.equal((await api('state')).emailConfigured, true)
})

test('duplicate submissions share one provider key and one durable reply', async (t) => {
  const { api, send, provider } = await setup(t)
  const [first, second] = await Promise.all([send(), send()])
  assert.deepEqual(first, second)
  const keys = new Set(provider.sends.map((s) => s.headers.get('idempotency-key')))
  assert.equal(keys.size, 1)
  assert.ok(!keys.has(null))
  assert.deepEqual((await api(thread)).replies, [first])
})

test('expired ambiguous deliveries require a provider check instead of blind replay', async (t) => {
  const { send, db, provider } = await setup(t)
  provider.sendStatus = 503
  await send(reply, 502)
  db.prepare('UPDATE inbox_replies SET created_at = ? WHERE request_id = ?').run(
    Date.now() - 24 * 3600_000,
    requestId,
  )
  provider.sendStatus = 200
  await send(reply, 409)
  assert.equal(provider.sends.length, 1)
})

test('ciphertext copied to another mailbox fails authentication before provider access', async (t) => {
  const { api, env, provider, db } = await setup(t)
  delete env.RESEND_INBOX_API_KEY
  env.ACHIEVA_INBOX_WRAP_KEY = wrapKey
  await api('inbox/connect', 200, { body: { key } })
  const reads = provider.reads.length
  env.ALERT_FROM = 'other@notify.example.org'
  db.prepare('UPDATE inbox_connections SET mailbox = ?').run(env.ALERT_FROM)
  await api('inbox', 503)
  assert.equal(provider.reads.length, reads)
  assert.equal(provider.sends.length, 0)
})

test('missing inbox configuration fails closed while the existing outbox keeps its sender', async (t) => {
  const { api, env, send, provider } = await setup(t)
  delete env.ACHIEVA_INBOX_OWNER
  await api('inbox', 503)
  await send(reply, 503)
  env.ACHIEVA_INBOX_OWNER = 'owner'
  delete env.RESEND_INBOX_API_KEY
  await api('inbox', 503)
  await api('inbox/connect', 503, { body: { key } })
  assert.equal((await api('state')).emailConfigured, true)
  assert.equal(provider.reads.length + provider.sends.length, 0)
})
