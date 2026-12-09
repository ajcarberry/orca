import { LoreErrorCode } from '@lore-vcs/sdk/types/enums'
import { loreErrorCode, runLoreRemoteCall } from './lore-sdk-call'
import { readLoreRevision } from './lore-status'
import type { LoreRemoteSyncResult } from './lore-types'

/** Pushes the current branch; the result carries the remote's new revision number. */
export async function pushLoreBranch(repositoryPath: string): Promise<LoreRemoteSyncResult> {
  let events
  try {
    events = await runLoreRemoteCall(repositoryPath, (lore, globals) =>
      lore.branchPush(globals, {})
    )
  } catch (error) {
    if (loreErrorCode(error) === LoreErrorCode.NO_REMOTE) {
      return { outcome: 'no-remote' }
    }
    throw error
  }
  const pushed = events.find((event) => event.tagName === 'branchPushRevisionPushEnd')?.data
  if (pushed) {
    return { outcome: 'done', revisionNumber: pushed.newRemoteRevisionNumber }
  }
  // With nothing to push Lore reports no pushed revision: the remote is already at the local one.
  if (events.find((event) => event.tagName === 'branchPush')?.data.flagAlreadyPushed) {
    return {
      outcome: 'done',
      revisionNumber: (await readLoreRevision(repositoryPath)).revisionNumber
    }
  }
  throw new Error('Lore reported no pushed revision')
}

/** Brings the checkout to the remote's latest revision of the current branch. */
export async function syncLoreRepository(repositoryPath: string): Promise<LoreRemoteSyncResult> {
  const events = await runLoreRemoteCall(repositoryPath, (lore, globals) =>
    lore.revisionSync(globals, {})
  )
  const target = events.find((event) => event.tagName === 'revisionSyncTarget')?.data
  if (!target) {
    throw new Error('Lore reported no sync target')
  }
  // Without a remote Lore syncs to the local revision and reports success.
  if (!target.remote) {
    return { outcome: 'no-remote' }
  }
  return { outcome: 'done', revisionNumber: target.targetRevisionNumber }
}
