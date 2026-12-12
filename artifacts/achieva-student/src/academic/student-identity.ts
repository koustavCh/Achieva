import type { Student } from './types.ts'

export const searchKey = (value: string) => value.normalize().trim().replace(/\s+/g, ' ').toLowerCase()

// Compare against the full roster so narrowing a search never changes the label.
// Only use this in views where staff may see the student's email.
export function studentLabel(s: Student, students: Student[]): string {
  const key = searchKey(s.name)
  return students.some((other) => other.id !== s.id && searchKey(other.name) === key)
    ? s.name + ' · ' + s.email
    : s.name
}
