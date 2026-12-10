import { runLoreCall } from './lore-sdk-call'
import type { LoreRevision } from './lore-types'

// Lore writes an all-zero hash where a revision has no parent.
const NO_PARENT = /^0+$/

export async function readLoreHistory(
  repositoryPath: string,
  limit: number
): Promise<LoreRevision[]> {
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.revisionHistory(globals, { length: limit })
  )
  const revisions: LoreRevision[] = []
  // Each entry is followed by its metadata events.
  for (const event of events) {
    if (event.tagName === 'revisionHistoryEntry') {
      const [parent] = event.data.parent
      revisions.push({
        revision: event.data.revision,
        revisionNumber: event.data.revisionNumber,
        parent: NO_PARENT.test(parent) ? null : parent,
        message: '',
        timestamp: 0
      })
      continue
    }
    const current = revisions.at(-1)
    if (event.tagName !== 'metadata' || !current) {
      continue
    }
    if (event.data.key === 'message') {
      current.message = String(event.data.value.data)
    } else if (event.data.key === 'timestamp') {
      current.timestamp = Number(event.data.value.data)
    }
  }
  return revisions
}
