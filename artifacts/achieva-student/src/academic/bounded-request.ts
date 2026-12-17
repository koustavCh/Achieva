export class WorkspaceTimeout extends Error {
  constructor() {
    super('The workspace took too long to respond. Check your connection and try again.')
  }
}

// Bound headers and JSON together. A response arriving after the deadline
// must never reach the caller, even if the transport ignores cancellation.
export async function boundedRequest(
  path: string,
  options: RequestInit,
  {
    controller = new AbortController(),
    timeout = options.method && options.method !== 'GET' ? 20_000 : 12_000,
    skipBody = (_response: Response) => false,
  }: {
    controller?: AbortController
    timeout?: number
    skipBody?: (response: Response) => boolean
  } = {},
) {
  // Keep the caller's signal usable for a separate receipt check after a timeout.
  const signal = options.signal
    ? AbortSignal.any([controller.signal, options.signal])
    : controller.signal
  const timer = setTimeout(() => controller.abort(new WorkspaceTimeout()), timeout)
  let cancel!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    signal.throwIfAborted()
    const res = await Promise.race([fetch(path, { ...options, signal }), cancelled])
    const body = skipBody(res) ? undefined : await Promise.race([res.json(), cancelled])
    return { res, body }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
