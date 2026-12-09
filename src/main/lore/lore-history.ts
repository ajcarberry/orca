import { runLoreCall } from './lore-sdk-call'
import type { LoreRevision } from './lore-types'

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
      revisions.push({
        revision: event.data.revision,
        revisionNumber: event.data.revisionNumber,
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
