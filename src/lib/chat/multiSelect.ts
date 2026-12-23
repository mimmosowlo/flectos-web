export function toggleMessageSelection(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export function selectedMessagesInOrder<T extends { id: string }>(
  messages: readonly T[],
  selected: ReadonlySet<string>,
): T[] {
  if (selected.size === 0) return []
  return messages.filter((m) => selected.has(m.id))
}

export function formatSelectedMessagesForCopy(
  messages: readonly { id: string; content: string; mediaUrl?: string }[],
  selected: ReadonlySet<string>,
): string {
  return selectedMessagesInOrder(messages, selected)
    .map((m) => m.content.trim() || m.mediaUrl || '')
    .filter((line) => line.length > 0)
    .join('\n')
}
