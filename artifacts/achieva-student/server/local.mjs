import { localDatabase, migrateLocal } from './local-db.mjs'
// Vite-only development. No hosted credentials or mail access.
export function localApi() {
  return {
    name: 'achieva-local-api',
    apply: 'serve',
    async configureServer(vite) {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(':memory:')
      migrateLocal(db)
      const DB = localDatabase(db)
      // These placeholders work only in the local in-memory development server.
      const { pbkdf2Sync } = await import('node:crypto')
      const localHash = (value) => {
        const salt = '00'.repeat(16)
        return salt + ':' + pbkdf2Sync(value, salt, 100000, 32, 'sha256').toString('hex')
      }
      const env = {
        DB,
        ACHIEVA_INSTRUCTOR_HASH: localHash('local-instructor'),
        ACHIEVA_STUDENT_HASH: localHash('local-student'),
      }
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        try {
          const { handleApi } = await vite.ssrLoadModule('/server/api.ts')
          const pieces = []
          for await (const part of req) pieces.push(part)
          const request = new Request('http://localhost' + req.url, {
            method: req.method,
            headers: req.headers,
            body: pieces.length ? Buffer.concat(pieces) : undefined,
          })
          const reply = await handleApi(request, env, 'development-only', 'Local instructor')
          res.writeHead(reply.status, Object.fromEntries(reply.headers))
          res.end(await reply.text())
        } catch (err) {
          next(err)
        }
      })
    },
  }
}
