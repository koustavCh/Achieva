import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
export const workspaces = sqliteTable('workspaces', {
  owner: text('owner_id').primaryKey().notNull(),
  version: integer('version').notNull(),
  payload: text('payload').notNull(),
  mail: text('mail').notNull(),
})
