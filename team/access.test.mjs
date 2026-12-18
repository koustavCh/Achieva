import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { migrateLocal, localDatabase } from '../artifacts/achieva-student/server/local-db.mjs'
import { migrateTeam } from './test-fixture.mjs'
import worker from '../dist/server/index.js'

const first = 'alpha@scarletmail.rutgers.edu',
  second = 'beta@rutgers.edu'
const origin = 'https://testing.invalid'
function harness(t) {
  const sql = new DatabaseSync(':memory:')
  migrateLocal(sql)
  migrateTeam(sql)
  t.after(() => sql.close())
  const env = {
    DB: localDatabase(sql),
    TEAM_SECRET: randomBytes(32).toString('hex'),
    TEAM_HOSTNAME: 'testing.invalid',
    TEAM_MEMBERS: [first, second].join(', '),
    RESEND_API_KEY: 'fixture',
  }
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails')
    sent.push(JSON.parse(options.body))
    return Response.json({ id: 'test' })
  })
  async function call(path, body, token, status = 200, headers = {}, url = origin) {
    const r = await worker.fetch(
      new Request(url + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Origin: origin,
          'X-Achieva-Client': '1',
          'Content-Type': 'application/json',
          ...(token ? { 'X-Achieva-Profile': token } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    )
    const raw = await r.text()
    assert.equal(r.status, status, path + ' ' + (r.status !== status ? raw.slice(0, 100) : ''))
    assert.match(r.headers.get('cache-control'), /no-store/)
    return status === 404 ? raw : JSON.parse(raw)
  }
  const ask = async (email = first) => {
    const before = sent.length
    const res = await call('team/request', { email })
    assert.deepEqual(res, { ok: true })
    assert.equal(sent.length, before + 1)
    const msg = sent.at(-1)
    assert.deepEqual(msg.to, [email])
    const code = msg.text.match(/\b\d{8}\b/)[0]
    assert.ok(!msg.subject.includes(code))
    return code
  }
  const activate = async (email = first) => call('team/activate', { email, code: await ask(email) })
  const login = async (pair, role = 'instructor', status = 200) =>
    (await call('login', { userId: role, password: pair[role] }, null, status)).token
  return { sql, env, sent, call, ask, activate, login }
}
test('the app preserves Origin on same-site writes while refusing null and foreign origins', async (t) => {
  const { call, env, sent } = harness(t)
  for (const path of ['/', '/index.html', '/student']) {
    const page = await worker.fetch(new Request(origin + path), env)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('Referrer-Policy'), 'same-origin')
  }
  for (const source of ['null', '', 'https://other.invalid']) {
    await call('team/request', { email: first }, null, 403, {
      Origin: source, 'Sec-Fetch-Site': 'same-origin',
    })
  }
  assert.equal(sent.length, 0)
  await call('team/request', { email: first }, null, 200, {
    Origin: origin, 'Sec-Fetch-Site': 'same-origin',
  })
  assert.equal(sent.length, 1)
})
test('only allowlisted Rutgers identities receive a code. No access via identity headers', async (t) => {
  const { call, sent, env, sql } = harness(t)
  for (const email of ['stranger@rutgers.edu', 'other@example.org', first + '.invalid', '']) {
    assert.deepEqual(await call('team/request', { email }), { ok: true })
  }
  assert.equal(sent.length, 0)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM team_members').get().n, 0)
  await call('state', null, null, 401, {
    'oai-authenticated-user-id': 'owner',
    'oai-authenticated-user-email': first,
  })
  await call('team/request', { email: first }, null, 403, { Origin: 'https://other.invalid' })
  await call('team/request', { email: first }, null, 403, { 'Sec-Fetch-Site': 'cross-site' })
  await call('team/request', { email: first }, null, 403, { 'X-Achieva-Client': '' })
  await call('team/request', { email: first }, null, 404, {}, 'https://preview.invalid')
  await call('team/request', { email: first }, null, 413, { 'Content-Length': '9000' })
  await call('team/request', { email: first, noise: 'a'.repeat(2300) }, null, 413)
  delete env.TEAM_SECRET
  await call('team/request', { email: first }, null, 503)
  assert.equal(sent.length, 0)
})
test('a one-use code issued to one mailbox cannot be spent by another. Credentials are role bound', async (t) => {
  const { call, ask, sql, login } = harness(t)
  const code = await ask()
  await call('team/activate', { email: second, code }, null, 400)
  const check = sql.prepare('SELECT challenge FROM team_members').get().challenge
  assert.equal(check.length, 64)
  const pair = await call('team/activate', { email: first, code })
  assert.notEqual(pair.student, pair.instructor)
  await call('team/activate', { email: first, code }, null, 400)
  assert.equal(sql.prepare('SELECT challenge FROM team_members').get().challenge, null)
  for (const role of ['instructor', 'student']) {
    assert.equal(pair[role].length, 48)
    assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM team_members').all()).includes(pair[role]))
    await login({ [role]: pair[role === 'student' ? 'instructor' : 'student'] }, role, 401)
    const token = await login(pair, role)
    const w = await call('state', undefined, token)
    assert.equal(w.profile.role, role)
    assert.equal(w.data.students[0].email, first)
    assert.equal(w.data.students[0].id, 'team-student')
    assert.equal(w.data.students[0].emailOptIn, false)
    assert.equal(w.data.emailEnabled, false)
    await call('logout', {}, token)
    await call('state', null, token, 401)
  }
})
test('new code request is throttled, attempt budget survives concurrency, expired code is rejected', async (t) => {
  const { call, ask, sent, sql } = harness(t)
  const code = await ask()
  await call('team/request', { email: first })
  assert.equal(sent.length, 1)
  await Promise.all(
    Array.from({ length: 5 }, () =>
      call(
        'team/activate',
        { email: first, code: code === '00000000' ? '00000001' : '00000000' },
        null,
        400,
      ),
    ),
  )
  await call('team/activate', { email: first, code }, null, 400)
  const other = await ask(second)
  sql.exec('UPDATE team_members SET issued_at=0')
  await call('team/activate', { email: second, code: other }, null, 400)
})
test('simultaneous attempts spend one code once and return only one password pair', async (t) => {
  const { ask, env } = harness(t)
  const code = await ask()
  const responses = await Promise.all(
    [1, 2].map(() =>
      worker.fetch(
        new Request(origin + '/api/team/activate', {
          method: 'POST',
          headers: { Origin: origin, 'X-Achieva-Client': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: first, code }),
        }),
        env,
      ),
    ),
  )
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400])
})
test('recovery preserves data, revokes old grants and passwords, and leaves another tester signed in', async (t) => {
  const { call, sql, activate, login, env } = harness(t)
  const one = await activate(),
    two = await activate(second)
  const a = await login(one),
    b = await login(one, 'student'),
    c = await login(two)
  const w = await call('state', null, a)
  sql.prepare('UPDATE team_members SET issued_at=0 WHERE email=?').run(first)
  const replacement = await activate()
  await login(one, 'student', 401)
  await login(one, 'instructor', 401)
  await call('state', null, a, 401)
  await call('state', null, b, 401)
  const fresh = await login(replacement)
  assert.deepEqual((await call('state', null, fresh)).data, w.data)
  assert.equal((await call('state', null, c)).data.students[0].email, second)
  env.TEAM_MEMBERS = second
  await call('state', null, fresh, 401)
  await login(replacement, 'instructor', 401)
  await call('state', null, c)
})
test('reset is instructor-only, requires the current revision and cannot touch a second workspace', async (t) => {
  const { call, activate, login } = harness(t)
  const one = await activate(),
    two = await activate(second)
  const a = await login(one),
    b = await login(one, 'student'),
    c = await login(two)
  const w = await call('state', null, a),
    other = await call('state', null, c)
  const reset = { confirm: 'RESET', version: w.version }
  await call('team/reset', reset, b, 403)
  await call('team/reset', { ...reset, confirm: 'incorrect' }, a, 400)
  assert.deepEqual(await call('team/reset', reset, a), { ok: true })
  await call('team/reset', reset, a, 409)
  const after = await call('state', null, b)
  assert.equal(after.version, w.version + 1)
  assert.equal(after.data.emailEnabled, false)
  assert.equal(after.data.students[0].email, first)
  assert.equal(after.data.students[0].emailOptIn, false)
  assert.deepEqual((await call('state', null, c)).data, other.data)
})

// Keep the clock fixed across asynchronous D1 operations. Use distinct test
// codes so a random collision can never mask a stale replacement.
function codeHarness(t) {
  const start = Date.parse('2026-12-17T20:00:00Z')
  let now = start
  t.mock.method(Date, 'now', () => now)
  const random = crypto.getRandomValues.bind(crypto)
  let next = 10000000
  t.mock.method(crypto, 'getRandomValues', (bytes) =>
    bytes instanceof Uint32Array ? bytes.fill(next++) : random(bytes),
  )
  const { call, sql, sent, ask } = harness(t)
  const at = (elapsed) => {
    now = start + elapsed
  }
  const request = async (email = first) => {
    assert.deepEqual(await call('team/request', { email }), { ok: true })
  }
  const use = (code, status) => call('team/activate', { email: first, code }, null, status)
  const activeCode = () =>
    sql.prepare('SELECT issued_at,attempts,challenge FROM team_members WHERE email=?').get(first)
  return { at, request, use, activeCode, sent, ask }
}

test('requests during cooldown leave all remaining hourly code attempts available', async (t) => {
  const { at, request, sent, ask } = codeHarness(t)
  await ask()
  for (const elapsed of [10000, 20000, 30000, 59999]) {
    at(elapsed)
    await request()
    assert.equal(sent.length, 1)
  }
  for (const elapsed of [65000, 125000, 185000]) {
    at(elapsed)
    await ask()
  }
  for (const elapsed of [245000, 3599999]) {
    at(elapsed)
    await request()
    assert.equal(sent.length, 4)
  }
  await ask(second)
  at(3600000)
  await ask()
})

test('simultaneous requests share one code slot and cooldown spans clock hours', async (t) => {
  const { at, request, sent, ask } = codeHarness(t)
  const burst = () => Promise.all(Array.from({ length: 10 }, () => request()))
  at(3599999)
  await burst()
  assert.equal(sent.length, 1)
  at(3600000)
  await burst()
  assert.equal(sent.length, 1)
  at(3659999)
  await ask()
})

for (const failure of [422, 429, 503, 'missing receipt', 'timeout']) {
  test('a replacement with ' + failure + ' preserves the code, expiry and attempt budget', async (t) => {
    const { at, request, use, activeCode, ask } = codeHarness(t)
    const original = await ask()
    await use('00000000', 400)
    const before = activeCode()
    assert.equal(before.attempts, 1)
    at(120000)
    globalThis.fetch.mock.mockImplementationOnce(async () => {
      if (failure === 'timeout') throw new DOMException('Timed out', 'TimeoutError')
      return Response.json({}, { status: typeof failure === 'number' ? failure : 200 })
    })
    await request()
    assert.equal(globalThis.fetch.mock.callCount(), 2)
    assert.deepEqual(activeCode(), before)
    at(15 * 60000 - 1)
    await use(original, 200)
    await use(original, 400)
  })
}

test('provider holds skip code requests without spending slots and failed submissions count', async (t) => {
  const { at, request, sent, ask, use } = codeHarness(t)
  const original = await ask()
  at(60000)
  globalThis.fetch.mock.mockImplementationOnce(async () =>
    Response.json({}, { status: 429, headers: { 'Retry-After': '240' } }),
  )
  await request()
  for (const elapsed of [120000, 180000, 240000]) {
    at(elapsed)
    await request()
  }
  assert.equal(globalThis.fetch.mock.callCount(), 2)
  await use(original, 200)
  at(300000)
  await ask()
  at(360000)
  await ask()
  at(420000)
  await request()
  assert.equal(globalThis.fetch.mock.callCount(), 4)
  assert.equal(sent.length, 3)
})

test('a confirmed replacement supersedes the original and can be used only once', async (t) => {
  const { at, ask, use } = codeHarness(t)
  const original = await ask()
  at(60000)
  const replacement = await ask()
  await use(original, 400)
  await use(replacement, 200)
  await use(replacement, 400)
})

test('a delayed provider response cannot supersede a newer confirmed code', async (t) => {
  const { at, request, ask, use } = codeHarness(t)
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  globalThis.fetch.mock.mockImplementationOnce(async (_, options) => {
    started.resolve(JSON.parse(options.body).text.match(/\b\d{8}\b/)[0])
    await finish.promise
    return Response.json({ id: 'delayed' })
  })
  const delayed = request()
  const stale = await started.promise
  at(65000)
  const current = await ask()
  finish.resolve()
  await delayed
  await use(stale, 400)
  await use(current, 200)
})
