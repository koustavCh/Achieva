// SQLite adapter shared by Vite and the API tests. Mirror D1's all-or-nothing batch behavior.
import { readFileSync, readdirSync } from 'node:fs'
export function migrateLocal(db) {
  const dir = new URL('../../../drizzle/', import.meta.url)
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort())
    db.exec(readFileSync(new URL(file, dir), 'utf8'))
}
export function localDatabase(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql)
      return {
        bind(...args) {
          const execute = () => ({ meta: stmt.run(...args) })
          return {
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => execute(),
            execute,
          }
        },
      }
    },
    async batch(statements) {
      db.exec('BEGIN')
      try {
        const results = statements.map((s) => s.execute())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
