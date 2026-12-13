import assert from 'node:assert/strict'
import test from 'node:test'
import { announceWorkspaceSave, watchWorkspaceUpdates } from './workspace-sync.ts'

function harness(t, profile = fresh.profile) {
  let ready,
    timer,
    editing = false,
    closed = false
  const saved = [],
    reads = [],
    updates = [],
    notices = []
  const win = new EventTarget()
  const doc = new EventTarget()
  const channels = []
  const prior = new Map()
  const install = (k, v) => {
    prior.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { configurable: true, value: v })
  }
  win.setTimeout = (fn, delay) => {
    timer = { fn, delay }
    return 1
  }
  win.clearTimeout = () => {
    timer = null
  }
  install('window', win)
  install('document', doc)
  install(
    'BroadcastChannel',
    class {
      constructor(name) {
        this.name = name
        channels.push(this)
      }
      postMessage(value) {
        saved.push(value)
        for (const other of channels)
          if (other !== this && !other.closed && other.name === this.name) other.onmessage?.()
      }
      close() {
        this.closed = true
      }
    },
  )
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/state?since=4')
    assert.equal(options.headers['X-Achieva-Profile'], 'test-token')
    assert.equal(options.cache, 'no-store')
    reads.push(options)
    return ready()
  })
  const stop = watchWorkspaceUpdates({
    token: 'test-token',
    profile,
    version: 4,
    editing: () => editing,
    apply: (data) => updates.push(data),
    expired: (status) => notices.push(status),
    unavailable: () => notices.push('unavailable'),
  })
  t.after(() => {
    if (!closed) stop()
    for (const [k, v] of prior) {
      if (v) Object.defineProperty(globalThis, k, v)
      else delete globalThis[k]
    }
  })
  return {
    doc,
    win,
    reads,
    saved,
    updates,
    notices,
    edit: (value) => {
      editing = value
    },
    stop: () => {
      closed = true
      stop()
    },
    delay: () => timer?.delay,
    step(fn) {
      ready = fn
      const work = timer
      timer = null
      return work.fn()
    },
  }
}
const fresh = {
  version: 5,
  profile: { role: 'instructor', studentId: '', expiresAt: 2000000000000 },
  data: { completed: { A: ['q'] } },
  mail: [],
}
const unchanged = () => new Response(null, { status: 204 })
test('instructor checks on visibility, focus, reconnect, a save hint and a quiet interval', async (t) => {
  const h = harness(t)
  await h.step(unchanged)
  assert.equal(h.delay(), 20_000)
  h.win.dispatchEvent(new Event('focus'))
  assert.equal(h.delay(), 100)
  await h.step(unchanged)
  h.doc.hidden = true
  h.doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(h.delay(), undefined)
  h.doc.hidden = false
  h.doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(h.delay(), 100)
  await h.step(unchanged)
  h.win.dispatchEvent(new Event('online'))
  assert.equal(h.delay(), 100)
  await h.step(unchanged)
  announceWorkspaceSave()
  assert.deepEqual(h.saved, ['saved'])
  assert.equal(h.delay(), 100)
  await h.step(() => Response.json(fresh))
  assert.deepEqual(h.updates, [fresh])
  assert.equal(h.reads.length, 5)
  assert.deepEqual(h.notices, [])
})
test('open editors defer checks and also defer late responses until safe', async (t) => {
  const h = harness(t)
  h.edit(true)
  await h.step(unchanged)
  assert.equal(h.reads.length, 0)
  h.edit(false)
  await h.step(() => {
    h.edit(true)
    return Response.json(fresh)
  })
  assert.deepEqual(h.updates, [])
  h.edit(false)
  await h.step(() => Response.json(fresh))
  assert.deepEqual(h.updates, [fresh])
})
test('stale versions, another profile, failed requests and expired sessions cannot overwrite data', async (t) => {
  const h = harness(t)
  await h.step(() => Response.json({ ...fresh, version: 3 }))
  await h.step(() => Response.json({ ...fresh, profile: { role: 'student' } }))
  await h.step(() => {
    throw new Error('Offline')
  })
  await h.step(() => new Response(null, { status: 401 }))
  assert.deepEqual(h.notices, ['unavailable', 401])
  assert.deepEqual(h.updates, [])
})
test('leaving the session cancels a late check and detaches every wake-up listener', async (t) => {
  const h = harness(t)
  const pending = Promise.withResolvers()
  const run = h.step(() => pending.promise)
  h.stop()
  assert.equal(h.reads[0].signal.aborted, true)
  pending.resolve(Response.json(fresh))
  await run
  h.win.dispatchEvent(new Event('focus'))
  announceWorkspaceSave()
  assert.equal(h.delay(), undefined)
  assert.deepEqual(h.updates, [])
  assert.deepEqual(h.notices, [])
})

const learner = {
  version: 5,
  profile: { role: 'student', studentId: 'st-01', expiresAt: fresh.profile.expiresAt },
  data: {
    students: [{ id: 'st-01' }],
    grades: [{ studentId: 'st-01', taskId: 'test', points: 89 }],
  },
  mail: [],
}
test('a student receives posted grades on an instructor save hint without sharing a snapshot', async (t) => {
  const h = harness(t, learner.profile)
  await h.step(unchanged)
  announceWorkspaceSave()
  assert.deepEqual(h.saved, ['saved'])
  assert.equal(h.delay(), 100)
  await h.step(() => Response.json(learner))
  assert.deepEqual(h.updates, [learner])
  assert.deepEqual(h.notices, [])
})
test('student checks defer during editing and ignore cross-profile or unfiltered data', async (t) => {
  const h = harness(t, learner.profile)
  h.edit(true)
  await h.step(unchanged)
  assert.equal(h.reads.length, 0)
  h.edit(false)
  for (const result of [
    fresh,
    { ...learner, profile: { ...learner.profile, studentId: 'st-02' } },
    { ...learner, profile: { ...learner.profile, expiresAt: 100 } },
    { ...learner, data: { students: [{ id: 'st-02' }] } },
    { ...learner, data: { students: [{ id: 'st-01' }, { id: 'st-02' }] } },
    { ...learner, mail: [{}] },
  ]) {
    await h.step(() => Response.json(result))
  }
  assert.deepEqual(h.updates, [])
  await h.step(() => new Response(null, { status: 403 }))
  assert.deepEqual(h.notices, ['unavailable', 403])
})
