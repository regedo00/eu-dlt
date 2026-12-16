export function confirmedEntityIds(
  rows: { from_entity_id: string | null; to_entity_id: string | null }[],
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.from_entity_id) ids.add(row.from_entity_id);
    if (row.to_entity_id) ids.add(row.to_entity_id);
  }
  return [...ids];
}
