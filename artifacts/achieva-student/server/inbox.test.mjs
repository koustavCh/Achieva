// End-to-end server boundary with real profile grants, migrated SQLite and intercepted mail.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
    loseReceipt: false,
    headers: {},
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init)
    const parsed = new URL(request.url)
    if (parsed.origin === 'https://api.resend.com' && request.method === 'GET') {
      provider.reads.push(request)
      if (provider.readStatus !== 200)
        return Response.json(
          { error: 'internal-diagnostics' },
          { status: provider.readStatus, headers: provider.headers },
        )
      if (parsed.pathname === '/emails/receiving')
        return Response.json({ data: [message], has_more: provider.more })
      if (parsed.pathname === '/emails/receiving/' + id) {
        await provider.duringDetail?.()
        return Response.json(message)
      }
    }
    if (request.url === 'https://api.resend.com/emails' && request.method === 'POST') {
      const raw = await request.text()
      provider.sends.push({ headers: request.headers, data: JSON.parse(raw), raw })
      provider.onDispatch?.()
      if (provider.loseReceipt) throw new TypeError('Disconnected after the provider accepted mail')
      return Response.json(
        provider.sendStatus === 200 ? { id: provider.receipt } : { error: 'internal-diagnostics' },
        { status: provider.sendStatus, headers: provider.headers },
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
    const expected = Array.isArray(status) ? status : [status]
    assert.ok(expected.includes(response.status), path + ': ' + (result.error ?? response.status))
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    provider.retryAfter = response.headers.get('retry-after')
    assert.doesNotMatch(
      JSON.stringify(result),
      /internal-diagnostics|internal-header|private HTML|read-fixture|send-fixture|payload_digest|payloadDigest/,
    )
    if (response.status >= 400) assert.deepEqual(Object.keys(result), ['error'])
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

test('a lost receipt survives reopening and only the original reviewed reply can be retried', async (t) => {
  const { api, send, provider, env, learner, db } = await setup(t)
  provider.loseReceipt = true
  await send(reply, 502)
  provider.loseReceipt = false
  await api('logout', 200, { body: {} })
  const { token } = await openProfile(env.DB, 'owner', 'instructor', '')
  await api(thread, 403, { token: learner.token })
  const listing = (await api('inbox', 200, { token })).messages[0]
  assert.equal(listing.pending, true)
  assert.equal(listing.replied, false)
  assert.ok(!JSON.stringify(listing).includes(requestId))
  const reopened = await api(thread, 200, { token })
  assert.deepEqual(reopened.replies, [])
  const { created_at: created } = db.prepare('SELECT created_at FROM inbox_replies').get()
  assert.deepEqual(reopened.pending, [
    {
      ...reply,
      createdAt: new Date(created).toISOString(),
      retryUntil: new Date(created + 23 * 3600_000).toISOString(),
    },
  ])
  const fresh = { ...reply, body: '  ' + reply.body + '\n', requestId: crypto.randomUUID() }
  await api(thread + '/reply', 409, { token, body: fresh })
  assert.equal(provider.sends.length, 1)
  const saved = reopened.pending[0]
  const retry = { requestId: saved.requestId, to: saved.to, body: saved.body }
  const accepted = await api(thread + '/reply', 200, { token, body: retry })
  assert.equal(provider.sends.length, 2)
  const [initial, repeated] = provider.sends
  const originalKey = initial.headers.get('idempotency-key')
  assert.ok(originalKey)
  assert.equal(repeated.headers.get('idempotency-key'), originalKey)
  assert.deepEqual(repeated.data, initial.data)
  const after = await api(thread, 200, { token })
  assert.deepEqual(after.replies, [accepted])
  assert.deepEqual(after.pending, [])
  assert.equal((await api('inbox', 200, { token })).messages[0].pending, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 1)
})

test('simultaneous fresh IDs for identical replies cannot both reach the provider', async (t) => {
  const { api, send, provider, db } = await setup(t)
  // Either tab can win the database reservation.
  const results = await Promise.all([
    send(reply, [200, 409]),
    send({ ...reply, requestId: crypto.randomUUID() }, [200, 409]),
  ])
  assert.equal(results.filter((r) => r.error).length, 1)
  assert.equal(provider.sends.length, 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 1)
  assert.deepEqual(
    (await api(thread)).replies,
    results.filter((r) => !r.error),
  )
})

test('an accepted reply blocks recomposition but permits a distinct follow-up', async (t) => {
  const { api, send, provider } = await setup(t)
  const sent = await send()
  await send({ ...reply, requestId: crypto.randomUUID() }, 409)
  assert.deepEqual(await send(), sent)
  assert.equal(provider.sends.length, 1)
  const followUp = { ...reply, body: 'The session starts at noon.', requestId: crypto.randomUUID() }
  await send(followUp)
  assert.equal(provider.sends.length, 2)
  assert.equal((await api(thread)).replies.length, 2)
})

test('an unresolved reply is hidden from other mailboxes and cannot block their own replies', async (t) => {
  const { api, env, provider, send } = await setup(t)
  provider.loseReceipt = true
  await send(reply, 502)
  provider.loseReceipt = false
  const original = env.ALERT_FROM
  const alternate = 'second@notify.example.org'
  env.ALERT_FROM = alternate
  provider.message.to = [alternate]
  assert.equal((await api('inbox')).messages[0].pending, false)
  assert.deepEqual((await api(thread)).pending, [])
  await send({ ...reply, requestId: crypto.randomUUID() })
  env.ALERT_FROM = original
  provider.message.to = [mailbox]
  const originalThread = await api(thread)
  assert.deepEqual(originalThread.replies, [])
  assert.equal(originalThread.pending[0].requestId, requestId)
  assert.equal(provider.sends.length, 2)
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

test('an expired pending reply remains visible and blocks a newly composed duplicate', async (t) => {
  const { api, send, db, provider } = await setup(t)
  provider.loseReceipt = true
  await send(reply, 502)
  provider.loseReceipt = false
  db.prepare('UPDATE inbox_replies SET created_at = ? WHERE request_id = ?').run(
    Date.now() - 24 * 3600_000,
    requestId,
  )
  const pending = (await api(thread)).pending
  assert.equal(pending.length, 1)
  assert.ok(Date.parse(pending[0].retryUntil) < Date.now())
  await send({ ...reply, requestId: crypto.randomUUID() }, 409)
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

function addHistoricalCopy(db, { sentAt, body = reply.body, recipient = to }) {
  const copy = { body, to: recipient, requestId: crypto.randomUUID() }
  db.prepare(
    `INSERT INTO inbox_replies
     (owner_id, mailbox, request_id, message_id, recipient, body, created_at, sent_at, receipt)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    'owner',
    mailbox,
    copy.requestId,
    id,
    recipient,
    body,
    sentAt ?? Date.now(),
    sentAt,
    sentAt === null ? null : 'earlier-acceptance',
  )
  return copy
}

test('a historical accepted twin blocks the unresolved key without erasing its history', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { api, send, provider, db } = await setup(t)
  provider.sendStatus = 429
  await send(reply, 429)
  provider.sendStatus = 200
  const accepted = addHistoricalCopy(db, { sentAt: Date.now() })
  const history = await api(thread)
  assert.equal(history.pending[0].retryBlocked, true)
  assert.equal(history.replies[0].requestId, accepted.requestId)
  assert.match((await send(reply, 409)).error, /matching reply/)
  const duplicate = { ...reply, requestId: crypto.randomUUID() }
  await send(duplicate, 429)
  assert.equal(provider.retryAfter, '1')
  assert.equal((await send(accepted)).requestId, accepted.requestId)
  now += 1000
  await send(duplicate, 409)
  assert.equal(provider.sends.length, 1)
  await send({ ...reply, body: 'A different follow-up', requestId: crypto.randomUUID() })
  assert.equal(provider.sends.length, 2)
  assert.equal((await api(thread)).pending[0].retryBlocked, true)
})

test('two historical pending keys block each other across line endings and address case', async (t) => {
  const { api, send, provider, db } = await setup(t)
  const first = addHistoricalCopy(db, { sentAt: null })
  const second = addHistoricalCopy(db, {
    sentAt: null,
    body: reply.body.replace('\n', '\r\n'),
    recipient: to.toUpperCase(),
  })
  assert.deepEqual(
    (await api(thread)).pending.map((r) => r.retryBlocked),
    [true, true],
  )
  await send(first, 409)
  await send(second, 409)
  assert.equal(provider.sends.length, 0)
})

test('retry conflicts cannot age out while the original key remains valid', async (t) => {
  const { api, send, provider, db } = await setup(t)
  addHistoricalCopy(db, { sentAt: Date.now() - 24 * 3600_000 })
  const pending = addHistoricalCopy(db, { sentAt: null })
  assert.equal((await api(thread)).pending[0].retryBlocked, undefined)
  db.prepare('UPDATE inbox_replies SET created_at=? WHERE request_id=?').run(
    Date.now() - 2 * 3600_000,
    pending.requestId,
  )
  assert.equal((await api(thread)).pending[0].retryBlocked, true)
  await send(pending, 409)
  assert.equal(provider.sends.length, 0)
})

test('a pending reply is bound to the exact reviewed provider request before dispatch', async (t) => {
  const { env, send, api, provider, db } = await setup(t)
  const original = structuredClone(provider.message)
  const from = env.ALERT_FROM
  const draft = { ...reply, body: 'Thank you!\nRésumé • “plan”' }
  const saved = () => db.prepare('SELECT * FROM inbox_replies').get()
  let reserved
  provider.onDispatch = () => {
    reserved = saved()
  }
  provider.loseReceipt = true
  await send(draft, 502)
  provider.loseReceipt = false
  const [first] = provider.sends
  const digest = createHash('sha256').update(first.raw).digest('hex')
  assert.equal(reserved.payload_digest, digest)
  assert.equal(reserved.sent_at, null)
  assert.deepEqual(saved(), reserved)
  const peer = await openProfile(env.DB, 'owner', 'instructor', '')
  const retry = (status) => api(thread + '/reply', status, { token: peer.token, body: draft })
  const pending = async () => {
    const detail = await api(thread)
    assert.ok(!JSON.stringify(detail).includes(digest))
    assert.equal(detail.pending.length, 1)
    return detail.pending[0]
  }
  for (const change of [
    () => {
      env.ALERT_FROM = 'New name <' + mailbox + '>'
    },
    () => {
      provider.message.subject = 'Different'
    },
    () => {
      provider.message.message_id = '<new@example.edu>'
    },
    () => {
      provider.message.headers.References = '<changed@example.org>'
    },
    () => {
      delete provider.message.headers.References
    },
    () => {
      provider.message.reply_to = ['changed@example.edu']
    },
  ]) {
    change()
    assert.equal((await pending()).payloadChanged, true)
    const { error } = await retry(409)
    assert.ok(!error.includes(digest))
    assert.deepEqual(saved(), reserved)
    assert.equal(provider.sends.length, 1)
    env.ALERT_FROM = from
    Object.assign(provider.message, structuredClone(original))
    assert.equal((await pending()).payloadChanged, undefined)
  }

  // A different mailbox may contain the same message ID. Never reuse a
  // request ID across those mailboxes or disclose the other pending body.
  env.ALERT_FROM = 'new@notify.example.org'
  provider.message.to = [env.ALERT_FROM]
  assert.deepEqual((await api(thread)).pending, [])
  await retry(409)
  assert.equal(provider.sends.length, 1)
  env.ALERT_FROM = from
  provider.message.to = [mailbox]

  const setDigest = db.prepare('UPDATE inbox_replies SET payload_digest=? WHERE request_id=?')
  for (const value of [null, 'short', '0'.repeat(64)]) {
    setDigest.run(value, requestId)
    assert.equal((await pending()).payloadChanged, true)
    assert.match((await retry(409)).error, /could not be verified/)
    assert.equal(saved().payload_digest, value)
    assert.equal(provider.sends.length, 1)
  }
  setDigest.run(digest, requestId)
  const receipt = await retry(200)
  assert.equal(provider.sends.length, 2)
  assert.equal(provider.sends[1].raw, first.raw)
  assert.equal(
    provider.sends[1].headers.get('idempotency-key'),
    first.headers.get('idempotency-key'),
  )
  assert.deepEqual((await api(thread)).pending, [])

  // An accepted legacy receipt remains readable without another preflight.
  setDigest.run(null, requestId)
  env.ALERT_FROM = 'Changed <' + mailbox + '>'
  provider.message.subject = 'Another subject'
  provider.readStatus = 503
  const reads = provider.reads.length
  assert.deepEqual(await retry(200), receipt)
  assert.equal(provider.reads.length, reads)
  assert.equal(provider.sends.length, 2)
})

test('inbox rate limits survive tab changes, keep the longest wait and allow receipt checks', async (t) => {
  let now = Date.parse('2031-01-03T00:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const { api, env, provider, db, send, learner } = await setup(t)
  const peer = await openProfile(env.DB, 'owner', 'instructor', '')
  env.ACHIEVA_TEST_TO = 'owner@example.edu'
  const receipt = await send()
  const another = { ...reply, requestId: crypto.randomUUID(), body: 'Follow up.' }
  const post = () => api(thread + '/reply', 429, { token: peer.token, body: another })
  provider.readStatus = 429
  provider.headers = { 'Retry-After': '30' }
  const limited = await api('inbox', 429)
  assert.match(limited.error, /429/)
  assert.ok(limited.error.includes(new Date(now + 30_000).toUTCString()))
  assert.equal(provider.retryAfter, '30')
  env.DB = localDatabase(db)
  provider.readStatus = 200
  const before = provider.reads.length
  await post()
  assert.equal(provider.retryAfter, '30')
  await api('test-delivery', 429, { body: {} })
  await api(thread + '/reply', 403, { token: learner.token, body: another })
  assert.equal(provider.retryAfter, null)
  assert.deepEqual(await send(), receipt)
  assert.equal(provider.reads.length, before)
  assert.equal(provider.sends.length, 1)
  assert.deepEqual((await api(thread)).replies, [receipt])
  assert.equal((await api('inbox')).messages[0].replied, true)

  now += 7000
  provider.readStatus = 429
  provider.headers = { 'Retry-After': '2' }
  await api(thread, 429)
  assert.equal(provider.retryAfter, '23')
  provider.headers = { 'Retry-After': new Date(now + 47_000).toUTCString() }
  await api(thread, 429)
  assert.equal(provider.retryAfter, '47')
  const reads = provider.reads.length
  now += 46_999
  await post()
  assert.equal(provider.retryAfter, '1')
  assert.equal(provider.reads.length, reads)
  now++
  provider.headers = { 'Retry-After': '17' }
  await post()
  assert.equal(provider.retryAfter, '17')
  assert.equal(provider.reads.length, reads + 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 1)
  assert.equal(provider.sends.length, 1)
})

test('reply and owner delivery limits share a clock and only an explicit retry resumes the original request', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { api, env, provider, db, send } = await setup(t)
  env.ACHIEVA_TEST_TO = 'owner@example.edu'
  const peer = await openProfile(env.DB, 'owner', 'instructor', '')
  provider.sendStatus = 429
  provider.headers = { 'Retry-After': '3' }
  await send(reply, 429)
  assert.equal(provider.retryAfter, '3')
  const first = provider.sends[0]
  const pending = (await api(thread)).pending
  assert.equal(pending.length, 1)
  assert.equal(pending[0].requestId, requestId)
  const before = provider.reads.length
  provider.sendStatus = 200
  const other = { ...reply, requestId: crypto.randomUUID(), body: 'Different.' }
  await send(other, 429)
  await api('test-delivery', 429, { body: {} })
  now += 2999
  await send(reply, 429)
  assert.equal(provider.retryAfter, '1')
  assert.equal(provider.reads.length, before)
  now++
  assert.equal(provider.sends.length, 1)
  assert.deepEqual((await api(thread)).pending, pending)
  const accepted = await api(thread + '/reply', 200, { token: peer.token, body: reply })
  assert.equal(provider.retryAfter, null)
  assert.equal(provider.sends.length, 2)
  const retry = provider.sends[1]
  assert.equal(retry.raw, first.raw)
  assert.equal(retry.headers.get('idempotency-key'), first.headers.get('idempotency-key'))
  assert.deepEqual((await api(thread)).pending, [])

  provider.sendStatus = 429
  provider.headers = { 'Retry-After': '9' }
  await api('test-delivery', 429, { body: {} })
  assert.deepEqual(provider.sends[2].data.to, [env.ACHIEVA_TEST_TO])
  const reads = provider.reads.length
  await send(other, 429)
  assert.equal(provider.retryAfter, '9')
  assert.deepEqual(await send(), accepted)
  assert.equal(provider.reads.length, reads)
  assert.equal(provider.sends.length, 3)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 1)
})

test('connection and concurrent read limits prevent a new reply reservation during preflight', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { api, provider, env, db, send } = await setup(t)
  delete env.RESEND_INBOX_API_KEY
  env.ACHIEVA_INBOX_WRAP_KEY = wrapKey
  provider.readStatus = 429
  provider.headers = { 'Retry-After': '8' }
  await api('inbox/connect', 429, { body: { key } })
  assert.equal(provider.retryAfter, '8')
  assert.equal((await api('inbox/connection')).connected, false)
  provider.readStatus = 200
  await api('inbox/connect', 200, { body: { key } })
  await send(reply, 429)
  assert.equal(provider.retryAfter, '8')
  now += 8000
  provider.duringDetail = async () => {
    provider.readStatus = 429
    provider.headers = { 'Retry-After': '6' }
    await api('inbox', 429)
    provider.readStatus = 200
  }
  await send(reply, 429)
  assert.equal(provider.retryAfter, '6')
  assert.equal(provider.sends.length, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 0)
})

test('a pause arriving after reservation still prevents dispatch and keeps the reviewed reply retryable', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { db, send, provider, api } = await setup(t)
  // Inject the shared pause at exactly the point a different request could
  // publish it, when our reservation becomes visible before the provider call.
  db.exec(`CREATE TEMP TRIGGER concurrent_pause AFTER INSERT ON inbox_replies
    BEGIN
      INSERT INTO mail_backoff (channel, retry_after) VALUES ('resend', NEW.created_at + 5000);
    END`)
  await send(reply, 429)
  assert.equal(provider.retryAfter, '5')
  assert.equal(provider.sends.length, 0)
  const { pending } = await api(thread)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].requestId, requestId)
  assert.equal(pending[0].payloadChanged, undefined)
  now += 5000
  assert.equal((await send()).requestId, requestId)
  assert.equal(provider.sends.length, 1)
  assert.equal(provider.sends[0].headers.get('idempotency-key'), 'achieva-inbox/' + requestId)
  assert.deepEqual((await api(thread)).pending, [])
})

test('a Resend pause before the atomic reply insert leaves a new draft usable the next day', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { api, db, env, send, provider } = await setup(t)
  const prepare = env.DB.prepare.bind(env.DB)
  let paused = false
  t.mock.method(env.DB, 'prepare', (sql) => {
    if (!paused && /INSERT OR IGNORE INTO inbox_replies/i.test(sql)) {
      paused = true
      db.prepare('INSERT INTO mail_backoff (channel, retry_after) VALUES (?, ?)').run('resend', now + 5000)
    }
    return prepare(sql)
  })
  await send(reply, 429)
  assert.equal(paused, true)
  assert.equal(provider.retryAfter, '5')
  assert.equal(provider.sends.length, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox_replies').get().n, 0)
  now += 24 * 3600000
  const fresh = await openProfile(env.DB, 'owner', 'instructor', '')
  const accepted = await api(thread + '/reply', 200, { token: fresh.token, body: reply })
  assert.equal(accepted.requestId, requestId)
  assert.equal(provider.sends.length, 1)
})
