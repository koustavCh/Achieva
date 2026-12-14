import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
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

// Access to an Achieva demonstration profile is separate from owner authentication.
// A session is valid only for the Sites user who opened it.
export const profileSessions = sqliteTable(
  'profile_sessions',
  {
    owner: text('owner_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    role: text('role').notNull(),
    studentId: text('student_id').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.tokenHash] })],
)

// Inbox state lives outside versioned academic snapshots and the reminder queue.
export const inboxReads = sqliteTable(
  'inbox_reads',
  {
    owner: text('owner_id').notNull(),
    mailbox: text('mailbox').notNull(),
    message: text('message_id').notNull(),
    openedAt: integer('opened_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.mailbox, t.message] })],
)

export const inboxReplies = sqliteTable(
  'inbox_replies',
  {
    owner: text('owner_id').notNull(),
    mailbox: text('mailbox').notNull(),
    request: text('request_id').notNull(),
    message: text('message_id').notNull(),
    recipient: text('recipient').notNull(),
    body: text('body').notNull(),
    createdAt: integer('created_at').notNull(),
    sentAt: integer('sent_at'),
    receipt: text('receipt'),
    payloadDigest: text('payload_digest'),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.mailbox, t.request] }),
    index('inbox_thread').on(t.owner, t.mailbox, t.message, t.sentAt),
  ],
)

// The site has no key read-back API. The wrapping secret lives in Sites.
export const inboxConnections = sqliteTable(
  'inbox_connections',
  {
    owner: text('owner_id').notNull(),
    mailbox: text('mailbox').notNull(),
    nonce: text('nonce').notNull(),
    ciphertext: text('ciphertext').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.mailbox] })],
)

// All tabs and outgoing channels share one Resend team limit.
export const mailBackoff = sqliteTable('mail_backoff', {
  channel: text('channel').primaryKey(),
  retryAfter: integer('retry_after').notNull(),
})
