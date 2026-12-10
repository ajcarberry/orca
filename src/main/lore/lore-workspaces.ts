import { access } from 'node:fs/promises'
import type { LoreInstanceCandidate } from './lore-instances'
import { dropLoreProcessClient, getLoreProcessClient } from './lore-process'

/** The working copy of a new workspace of the Lore project at `repositoryPath`, at the first free candidate. */
export function createLoreWorkspaceFolder(
  repositoryPath: string,
  candidates: LoreInstanceCandidate[]
): Promise<LoreInstanceCandidate> {
  return getLoreProcessClient(repositoryPath).call('createLoreInstance', repositoryPath, candidates)
}

/** Removing a workspace deletes its working copy, so one with uncommitted changes needs `force`. */
export async function assertLoreWorkspaceCleanForRemoval(
  workspacePath: string,
  force: boolean | undefined
): Promise<void> {
  // A folder removed by hand has nothing left to lose.
  const folderExists = await access(workspacePath).then(
    () => true,
    () => false
  )
  if (force || !folderExists) {
    return
  }
  const changes = await getLoreProcessClient(workspacePath).call(
    'countLoreInstanceChanges',
    workspacePath
  )
  if (changes > 0) {
    throw new Error(
      `This workspace has ${changes} uncommitted ${changes === 1 ? 'change' : 'changes'}`
    )
  }
}

/** Deletes a workspace's working copy with whatever is uncommitted in it; its branch stays. */
export async function deleteLoreWorkspaceFolder(
  repositoryPath: string,
  workspacePath: string
): Promise<void> {
  // The copy's own process must not hold anything open in the folder being deleted.
  dropLoreProcessClient(workspacePath)
  await getLoreProcessClient(repositoryPath).call(
    'deleteLoreInstance',
    repositoryPath,
    workspacePath
  )
}

export const LORE_BRANCH_KEPT_WARNING =
  'Lore cannot delete a branch, so this workspace’s branch is kept.'
