// Synthetic users for isolated Node tests only. This module is never bundled.
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const secret = randomBytes(32).toString('hex')
export function migrateTeam(sqlite) {
  const dir = new URL('./migrations/', import.meta.url)
  for (const file of readdirSync(dir)
    .filter((n) => n.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL(file, dir), 'utf8'))
}

export async function createTester(db, email) {
  const instructor = randomBytes(24).toString('hex'),
    student = randomBytes(24).toString('hex')
  const owner = randomBytes(16).toString('hex'),
    alias = randomBytes(16).toString('hex')
  const verifier = (role, pw) =>
    createHmac('sha256', secret)
      .update(JSON.stringify(['password', role, pw]))
      .digest('hex')
  await db
    .prepare(
      'INSERT INTO team_members (email,owner_id,alias_id,instructor_hash,student_hash) VALUES(?,?,?,?,?)',
    )
    .bind(email, owner, alias, verifier('instructor', instructor), verifier('student', student))
    .run()
  const env = {
    DB: db,
    TEAM_HOSTNAME: 'testing.invalid',
    TEAM_MEMBERS: email,
    TEAM_SECRET: secret,
    RESEND_API_KEY: 'fixture',
    RESEND_INBOX_API_KEY: 'fixture',
  }
  return { instructor, student, owner, env, alias }
}
