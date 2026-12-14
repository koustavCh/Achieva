import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { setTimeout as pause } from 'node:timers/promises'
import { loadComponents } from './test-components.mjs'
export { createContext } from 'react'

// Run the real TSX callbacks one component at a time, without a browser.
// Only imports in our TSX files see the small hook implementation below.
export function loadInteractive(exportsByFile = {}) {
  const components = loadComponents(exportsByFile)
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'react' && context.parentURL?.endsWith('.tsx'))
        return { shortCircuit: true, url: import.meta.url }
      if (name === 'react-dom' && context.parentURL?.endsWith('/workspace.tsx'))
        return { shortCircuit: true, url: 'data:text/javascript,export const createPortal=n=>n' }
      if (context.parentURL?.endsWith('.ts') && name.startsWith('.') && !name.endsWith('.ts'))
        name += '.ts'
      return next(name, context)
    },
  })
  return {
    deregister() {
      hooks.deregister()
      components.deregister()
    },
  }
}

let active
let lastId = 0
const slot = () => (active.slots[active.index++] ??= {})
const changed = (old, deps) =>
  !old || !deps || old.length !== deps.length || old.some((v, i) => !Object.is(v, deps[i]))

export const useContext = () =>
  typeof active.context === 'function' ? active.context() : active.context
export const useRef = (initial) => (slot().ref ??= { current: initial })
export const useId = () => (slot().id ??= 'test-' + ++lastId)
export const useCallback = (fn, deps) => useMemo(() => fn, deps)
export function useMemo(fn, deps) {
  const state = slot()
  if (changed(state.deps, deps)) {
    state.value = fn()
    state.deps = deps
  }
  return state.value
}
export function useState(initial) {
  const component = active
  const state = slot()
  if (!state.update) {
    state.value = typeof initial === 'function' ? initial() : initial
    state.update = (fn) => {
      const next = typeof fn === 'function' ? fn(state.value) : fn
      if (!Object.is(next, state.value)) component.dirty = true
      state.value = next
    }
  }
  return [state.value, state.update]
}
export function useEffect(fn, deps) {
  const state = slot()
  if (changed(state.deps, deps)) {
    state.deps = deps
    active.effects.push(() => {
      state.cleanup?.()
      const handle = fn()
      state.cleanup = typeof handle === 'function' ? handle : undefined
    })
  }
}
export const useLayoutEffect = useEffect

export function mount(Component, { context, beforeEffects } = {}) {
  const instance = { context, slots: [] }
  function render(props = {}) {
    const prior = active
    active = instance
    try {
      for (let turn = 0; turn < 12; turn++) {
        Object.assign(instance, { dirty: false, index: 0, effects: [] })
        const tree = Component(props)
        beforeEffects?.(tree)
        for (const effect of instance.effects) effect()
        if (!instance.dirty) return tree
      }
      throw Error('Repeated render of ' + Component.name)
    } finally {
      active = prior
    }
  }
  render.unmount = () => {
    for (const state of instance.slots) state.cleanup?.()
    instance.slots = []
  }
  return render
}

export function nodes(tree, tag) {
  if (Array.isArray(tree)) return tree.flatMap((node) => nodes(node, tag))
  if (!tree?.props) return []
  const children = nodes(tree.props.children, tag)
  return tree.type === tag || tree.type?.name === tag ? [tree, ...children] : children
}
export function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('')
  if (tree?.props) return text(tree.props.children)
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : ''
}
export function button(tree, label) {
  const found = nodes(tree, 'button').filter(
    (el) => text(el).trim() === label || el.props['aria-label'] === label,
  )
  assert.equal(found.length, 1, 'Expected one button named ' + label)
  return found[0]
}

export async function until(check) {
  // Allow pending crypto/database work to finish even in a parallel test run.
  // This clock is independent of the simulated workspace date and deadlines.
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    if (check()) return
    await pause(2)
  }
  assert.fail('Component did not reach the expected state')
}

export function session(
  t,
  Component,
  { state, path = '/', token = 'fixture', fetch, preview } = {},
) {
  const previous = new Map()
  function install(key, value) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    globalThis[key] = value
  }
  const requests = []
  const leaves = []
  const storage = new Map([['ach-profile-grant', token]])
  storage.set('ach-course-filters', '{}')
  if (preview) {
    storage.set('ach-view', 'student')
    storage.set('ach-student', preview)
  }
  const location = new URL(path, 'https://fixture.invalid/')
  const history = {
    state: {},
    replaceState(value, unused, url) {
      history.state = value
      if (url) location.href = new URL(url, location).href
    },
  }
  history.pushState = history.replaceState
  install('history', history)
  install('location', location)
  install(
    'window',
    Object.assign(new EventTarget(), {
      location,
      history,
      scrollTo() {},
      scrollY: 0,
      setTimeout: () => 0,
      clearTimeout() {},
    }),
  )
  install(
    'document',
    Object.assign(new EventTarget(), {
      hidden: false,
      body: {},
      querySelector: () => null,
      querySelectorAll: () => [],
    }),
  )
  install('sessionStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  })
  install(
    'BroadcastChannel',
    class {
      postMessage() {}
      close() {}
    },
  )
  install('fetch', async (url, options) => {
    const method = options.method || 'GET'
    const body = options.body && JSON.parse(options.body)
    requests.push({ url, method, body, signal: options.signal })
    if (fetch) return fetch(url, options)
    assert.equal(method, 'GET')
    assert.equal(url, '/api/state')
    return Response.json(state)
  })
  const leave = (reason) => leaves.push(reason)
  const view = mount(Component)
  const render = () => view({ token, leave })
  const workspace = () => render().props.value
  t.after(() => {
    view.unmount()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  return {
    requests,
    leaves,
    render,
    workspace,
    ready: () => until(workspace),
    revision: () => nodes(render(), 'Shell')[0]?.key,
  }
}
