import { LoreFileAction as SdkFileAction, LoreNodeType } from '@lore-vcs/sdk/types/enums'
import { runLoreCall } from './lore-sdk-call'
import type { LoreFileAction, LoreStatus, LoreStatusFile } from './lore-types'

const FILE_ACTIONS: Partial<Record<SdkFileAction, LoreFileAction>> = {
  [SdkFileAction.KEEP]: 'modify',
  [SdkFileAction.ADD]: 'add',
  [SdkFileAction.DELETE]: 'delete',
  [SdkFileAction.MOVE]: 'move'
}

/** The working copy against its current revision. Reads local state only, so it never waits on a server. */
export async function readLoreStatus(repositoryPath: string): Promise<LoreStatus> {
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.repositoryStatus({ ...globals, offline: true }, { scan: true, staged: true })
  )
  const revision = events.find((event) => event.tagName === 'repositoryStatusRevision')?.data
  if (!revision) {
    throw new Error('Lore reported no revision for the repository status')
  }

  const files: LoreStatusFile[] = []
  for (const event of events) {
    if (event.tagName !== 'repositoryStatusFile' || event.data.type !== LoreNodeType.FILE) {
      continue
    }
    const action = FILE_ACTIONS[event.data.action]
    if (!action) {
      continue
    }
    files.push({
      path: event.data.path,
      action,
      ...(action === 'move' ? { fromPath: event.data.fromPath } : {}),
      staged: event.data.flagStaged
    })
  }
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))

  return {
    branchName: revision.branchName,
    revision: revision.revision,
    revisionNumber: revision.revisionNumber,
    files
  }
}
