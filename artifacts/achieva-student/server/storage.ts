import type { Data, Mail, State } from '../src/academic/types'
import { Problem } from './validation'

type Change = { meta: { changes: number } }
interface Statement {
  bind(...args: (number | string)[]): Statement
  first(): Promise<unknown>
  all(): Promise<{ results: unknown[] }>
  run(): Promise<Change>
}
export type Database = {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<Change[]>
}
export type Snapshot = Pick<State, 'version' | 'data' | 'mail'>
type Stored = { version: number; payload: string; mail: string }
type Page = { part: number; content: string }
export const conflict = 'This workspace changed. Refresh the page and try again.'
// The application still renders the whole workspace in memory. Keep a separate
// budget for that work, independent of either the D1 row or HTTP update size.
export const maxBytes = 8_000_000
const inlineBytes = 512_000
const pageSize = 256_000
const marker = '@pages:'
// A snapshot lives for one request. For edits, send only changed pages to D1.
// Keeping the original text also avoids a second comparison query per page.
const loadedPages = new WeakMap<Snapshot, string[]>()
const encoder = new TextEncoder()
export const bytes = (value: string) => encoder.encode(value).byteLength
function usage(payload: string, outbox: string, mail: Mail[]) {
  // Allow for bounded failure details after claiming a provider delivery.
  const reserve = mail.filter((m) => m.status === 'queued').length * 256
  return bytes(payload) + bytes(outbox) + reserve
}
export function storageUsed(state: Snapshot) {
  return usage(JSON.stringify(state.data), JSON.stringify(state.mail), state.mail)
}

// Bound the number of UTF-16 units per row. Even a page of three-byte characters
// fits comfortably, and a character outside the BMP never straddles two rows.
function pagesOf(text: string) {
  const pages: string[] = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + pageSize, text.length)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
    pages.push(text.slice(start, end))
    start = end
  }
  return pages
}

export async function readStored(db: Database, owner: string): Promise<Snapshot | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = (await db
      .prepare('SELECT version, payload, mail FROM workspaces WHERE owner_id = ?')
      .bind(owner)
      .first()) as Stored | null
    if (!row) return null
    const { version, payload, mail } = row
    if (!payload.startsWith(marker)) {
      return { version, data: JSON.parse(payload) as Data, mail: JSON.parse(mail) as Mail[] }
    }
    // Read pages only if their parent is still the observed version. A concurrent
    // replacement between the header and this query retries the complete read.
    const { results } = await db
      .prepare(
        'SELECT part, content FROM workspace_parts JOIN workspaces USING(owner_id) WHERE owner_id = ? AND version = ? ORDER BY part',
      )
      .bind(owner, version)
      .all()
    const pages = results as Page[]
    if (!pages.length) continue
    if (pages.length !== Number(payload.slice(marker.length)) || pages.some((p, i) => p.part !== i))
      throw new Problem('Could not load the full workspace. Please retry.', 503)
    const contents = pages.map((p) => p.content)
    const [data, messages] = JSON.parse(contents.join('')) as [Data, Mail[]]
    const state = { version, data, mail: messages }
    loadedPages.set(state, contents)
    return state
  }
  throw new Problem(conflict, 409)
}

export async function writeStored(db: Database, owner: string, state: Snapshot) {
  const payload = JSON.stringify(state.data)
  const mail = JSON.stringify(state.mail)
  const size = usage(payload, mail, state.mail)
  if (size > maxBytes)
    throw new Problem(
      'This change would exceed the 8 MB workspace limit. Your last saved records are intact. Reduce the update or free space before trying again.',
      413,
    )
  const pages = size > inlineBytes ? pagesOf('[' + payload + ',' + mail + ']') : []
  // A D1 batch is a transaction. Check the original version inside EVERY page
  // mutation, then advance it last. A stale writer cannot touch any page, even
  // if a different writer already installed the version it wanted to create.
  const guard = 'EXISTS (SELECT 1 FROM workspaces WHERE owner_id = ? AND version = ?)'
  const prior = loadedPages.get(state)
  const statements = [
    db
      .prepare('DELETE FROM workspace_parts WHERE owner_id = ? AND part >= ? AND ' + guard)
      .bind(owner, pages.length, owner, state.version),
    ...pages.flatMap((content, part) =>
      prior?.[part] === content
        ? []
        : db
            .prepare(
              'INSERT INTO workspace_parts (owner_id, part, content) SELECT ?, ?, ? WHERE ' +
                guard +
                ' ON CONFLICT(owner_id, part) DO UPDATE SET content = excluded.content WHERE workspace_parts.content <> excluded.content',
            )
            .bind(owner, part, content, owner, state.version),
    ),
    db
      .prepare(
        'UPDATE workspaces SET payload = ?, mail = ?, version = version + 1 WHERE owner_id = ? AND version = ?',
      )
      .bind(
        pages.length ? marker + pages.length : payload,
        pages.length ? '[]' : mail,
        owner,
        state.version,
      ),
  ]
  const results = await db.batch(statements)
  if (results.at(-1)?.meta.changes !== 1) throw new Problem(conflict, 409)
  loadedPages.set(state, pages)
  state.version++
  return size
}
