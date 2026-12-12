import { handleApi, type ApiEnv } from './api'

// The build embeds the Vite output. Only public, generated assets are served.
declare const __ACHIEVA_FILES__: Record<string, [string, string]>
const assets = __ACHIEVA_FILES__
export default {
  async fetch(request: Request, env: ApiEnv): Promise<Response> {
    const url = new URL(request.url)
    const headers = request.headers
    const userId = headers.get('oai-authenticated-user-id')
    if (!userId)
      return Response.json(
        { error: 'Sign in to use Achieva.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      )
    if (url.pathname.startsWith('/api/')) {
      if (
        request.method !== 'GET' &&
        (headers.get('X-Achieva-Client') !== '1' ||
          !headers.get('Content-Type')?.startsWith('application/json') ||
          (headers.has('Sec-Fetch-Site')
            ? headers.get('Sec-Fetch-Site') !== 'same-origin'
            : headers.has('Origin') && headers.get('Origin') !== url.origin))
      ) {
        return Response.json({ error: 'Use the signed-in Achieva workspace.' }, { status: 403 })
      }
      let name = headers.get('oai-authenticated-user-full-name')
      if (name && headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
        try {
          name = decodeURIComponent(name)
        } catch {
          name = null
        }
      }
      return handleApi(
        request,
        env,
        userId,
        name || headers.get('oai-authenticated-user-email')?.split('@')[0] || 'Workspace owner',
      )
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response('Method not allowed', { status: 405 })
    const file = assets[url.pathname] ?? (!url.pathname.includes('.') ? assets['/index.html'] : null)
    if (!file) return new Response('Missing asset', { status: 404 })
    return new Response(request.method === 'HEAD' ? null : file[1], {
      headers: {
        'Content-Type': file[0],
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': url.pathname.startsWith('/assets/')
          ? 'private, max-age=86400, immutable'
          : 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
      },
    })
  },
}
