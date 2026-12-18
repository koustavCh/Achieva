import { handleApi, read, initialWorkspace } from './api'
import {
  access,
  identify,
  issue,
  forMember,
  protectedHeaders,
  answer,
  fields,
  type TeamEnv,
} from './team-access'
import { requireProfile } from './profiles'
import { studentData } from './student-access'
import { Problem } from './validation'
import { conflict, writeStored } from './storage'
import { reconcile } from './mail'

declare const __ACHIEVA_FILES__: Record<string, [string, string]>
const assets = __ACHIEVA_FILES__

type Context = { waitUntil: (promise: Promise<void>) => void }

async function api(request: Request, env: TeamEnv, url: URL, ctx?: Context) {
  const headers = request.headers
  const path = url.pathname
  if (
    request.method !== 'GET' &&
    (headers.get('X-Achieva-Client') !== '1' ||
      headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json' ||
      headers.get('Origin') !== url.origin ||
      (headers.has('Sec-Fetch-Site') && headers.get('Sec-Fetch-Site') !== 'same-origin'))
  )
    throw new Problem('Use the signed-in Achieva workspace.', 403)

  if (['/api/login', '/api/team/request', '/api/team/activate'].includes(path)) {
    const result = await access(
      request,
      env,
      path,
      ctx ? (promise) => ctx.waitUntil(promise) : undefined,
    )
    if (result instanceof Response) return result
    if (result.role === 'student') {
      const snapshot = await read(forMember(env, result.member), result.member.owner_id)
      studentData(snapshot.data, 'team-student', true)
    }
    return issue(env, result)
  }
  const member = await identify(request, env)
  const owner = member.owner_id
  const provider = forMember(env, member)
  if (path === '/api/team/reset') {
    if (request.method !== 'POST') throw new Problem('Unsupported method.', 405)
    const profile = await requireProfile(request, env.DB, owner, 'team-student')
    if (profile.role !== 'instructor')
      throw new Problem('Sign in as Instructor to reset your records.', 403)
    const input = await fields(request)
    if (input.confirm !== 'RESET') throw new Problem('Confirm reset.', 400)
    const before = await read(provider, owner)
    if (input.version !== before.version || before.mail.some((m) => m.status === 'queued'))
      throw new Problem(conflict, 409)
    const data = initialWorkspace(member.email)
    await writeStored(env.DB, owner, {
      version: before.version,
      data,
      mail: reconcile(data, [], false),
    })
    return answer({ ok: true })
  }
  return handleApi(request, provider, owner, 'Team Instructor')
}

export default {
  async fetch(request: Request, env: TeamEnv, ctx?: Context): Promise<Response> {
    const url = new URL(request.url)
    // Preview URLs never share the production test database or accept credentials.
    if (!env.TEAM_HOSTNAME || url.hostname !== env.TEAM_HOSTNAME || url.protocol !== 'https:')
      return new Response('Team testing is unavailable at this address.', {
        status: 404,
        headers: protectedHeaders,
      })
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, env, url, ctx)
      } catch (error) {
        const e =
          error instanceof Problem ? error : new Problem('Workspace temporarily unavailable.', 503)
        return Response.json({ error: e.message }, { status: e.status, headers: protectedHeaders })
      }
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response('Method not allowed', { status: 405 })
    const file =
      (Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : undefined) ??
      (!url.pathname.includes('.') ? assets['/index.html'] : null)
    if (!file) return new Response('Missing asset', { status: 404 })
    return new Response(request.method === 'HEAD' ? null : file[1], {
      headers: {
        'Content-Type': file[0],
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': url.pathname.startsWith('/assets/')
          ? 'private, max-age=86400, immutable'
          : 'private, no-store',
        // A no-referrer document can send Origin: null on same-origin writes.
        // Keep the required Origin and suppress referrers to other sites.
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      },
    })
  },
}
