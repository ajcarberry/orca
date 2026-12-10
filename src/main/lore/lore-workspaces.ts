import type { LoreInstanceCandidate } from './lore-instances'
import { dropLoreProcessClient, getLoreProcessClient } from './lore-process'

/** The working copy of a new workspace of the Lore project at `repositoryPath`, at the first free candidate. */
export function createLoreWorkspaceFolder(
  repositoryPath: string,
  candidates: LoreInstanceCandidate[]
): Promise<LoreInstanceCandidate> {
  return getLoreProcessClient(repositoryPath).call('createLoreInstance', repositoryPath, candidates)
}

async function assertNoUncommittedChanges(
  repositoryPath: string,
  workspacePath: string
): Promise<void> {
  const changes = await getLoreProcessClient(repositoryPath).call(
    'countLoreInstanceChanges',
    repositoryPath,
    workspacePath
  )
  if (changes > 0) {
    throw new Error(
      `This workspace has ${changes} uncommitted ${changes === 1 ? 'change' : 'changes'}. Commit first, or force the removal to delete its folder and everything uncommitted in it.`
    )
  }
}

/** Removing a workspace deletes its working copy, so one with uncommitted changes needs `force`. */
export async function assertLoreWorkspaceCleanForRemoval(
  repositoryPath: string,
  workspacePath: string,
  force: boolean | undefined
): Promise<void> {
  if (!force) {
    await assertNoUncommittedChanges(repositoryPath, workspacePath)
  }
}

/** Deletes a workspace's working copy; its branch stays. Without `force`, changes made since the check above still refuse. */
export async function deleteLoreWorkspaceFolder(
  repositoryPath: string,
  workspacePath: string,
  force: boolean | undefined
): Promise<void> {
  if (!force) {
    await assertNoUncommittedChanges(repositoryPath, workspacePath)
  }
  // The copy's own process must not hold anything open in the folder being deleted.
  dropLoreProcessClient(workspacePath)
  await getLoreProcessClient(repositoryPath).call(
    'deleteLoreInstance',
    repositoryPath,
    workspacePath
  )
  // A status read during the delete starts that process again.
  dropLoreProcessClient(workspacePath)
}

export const LORE_BRANCH_KEPT_WARNING =
  'Lore cannot delete a branch, so this workspace’s branch is kept.'
