import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
export const workspaces = sqliteTable('workspaces', {
  owner: text('owner_id').primaryKey().notNull(),
  version: integer('version').notNull(),
  payload: text('payload').notNull(),
  mail: text('mail').notNull(),
})

// Overflow pages are scoped to the owner and replaced atomically with the version check.
export const workspaceParts = sqliteTable(
  'workspace_parts',
  {
    owner: text('owner_id').notNull(),
    part: integer('part').notNull(),
    content: text('content').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.part] })],
)
