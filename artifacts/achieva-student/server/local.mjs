// Vite-only development. No hosted credentials or mail access.
export function localApi() {
  return {
    name: 'achieva-local-api',
    apply: 'serve',
    async configureServer(vite) {
      const { DatabaseSync } = await import('node:sqlite')
      const { readFileSync } = await import('node:fs')
      const db = new DatabaseSync(':memory:')
      db.exec(
        readFileSync(new URL('../../../drizzle/0000_achievaworkspace.sql', import.meta.url), 'utf8'),
      )
      const DB = {
        prepare(sql) {
          return {
            bind(...args) {
              const stmt = db.prepare(sql)
              return {
                first: async () => stmt.get(...args) ?? null,
                run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
              }
            },
          }
        },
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
          const reply = await handleApi(request, { DB }, 'development-only', 'Local instructor')
          res.writeHead(reply.status, Object.fromEntries(reply.headers))
          res.end(await reply.text())
        } catch (err) {
          next(err)
        }
      })
    },
  }
}
