import { LoreErrorCode } from '@lore-vcs/sdk/types/enums'
import { loreErrorCode, runLoreContentCall } from './lore-sdk-call'

export async function commitLoreStaged(
  repositoryPath: string,
  message: string
): Promise<{ revision: string; revisionNumber: number }> {
  const events = await runLoreContentCall(repositoryPath, (lore, globals) =>
    lore.revisionCommit(globals, { message })
  ).catch((error: unknown) => {
    if (loreErrorCode(error) === LoreErrorCode.NOTHING_STAGED) {
      throw new Error('Nothing is staged', { cause: error })
    }
    throw error
  })
  const committed = events.find((event) => event.tagName === 'revisionCommitRevision')?.data
  if (!committed) {
    throw new Error('Lore reported no revision for the commit')
  }
  return { revision: committed.revision, revisionNumber: committed.revisionNumber }
}
