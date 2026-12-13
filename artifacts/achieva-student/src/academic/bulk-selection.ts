// A student ID or student-task pair can refer to a changed record after a save.
// Only the snapshot reviewed by the instructor may supply deletion checkmarks.
export function bulkSelection(version: number, ids: string[] = []) {
  return { version, ids: new Set(ids) }
}

type Selection = ReturnType<typeof bulkSelection>

export function selectedIds(selection: Selection, version: number): ReadonlySet<string> {
  return selection.version === version ? selection.ids : new Set<string>()
}

export function toggleSelection(previous: Selection, version: number, id: string) {
  const ids = new Set(selectedIds(previous, version))
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return { version, ids }
}
