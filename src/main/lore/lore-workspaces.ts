import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { isLoreRepo } from '../../shared/repository/repo-kind'
import type { LoreVcsSettings } from '../../shared/lore/lore-vcs-settings'
import type { LoreInstanceCandidate } from './lore-instances'
import { dropLoreProcessClient, getLoreProcessClient } from './lore-process'

/** A Lore working copy the workspace owns; Lore deletes it, never the task folder cleanup. */
export type LoreWorkspaceTaskFolder = { taskFolderRoot: string; loreRepositoryPath: string }

/** Whether a new workspace of this project gets its own Lore working copy: a local Lore project while Lore is on. */
export function createsLoreWorkspaces(
  repo: Parameters<typeof isLoreRepo>[0] & Parameters<typeof getRepoExecutionHostId>[0],
  settings: LoreVcsSettings
): boolean {
  return (
    isLoreRepo(repo) &&
    getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
    settings.experimentalLoreVcs === true
  )
}

/** The working copy of a new workspace of the Lore project at `repositoryPath`, at the first free candidate. */
export async function createLoreWorkspaceTaskFolder(
  repositoryPath: string,
  candidates: LoreInstanceCandidate[],
  baseBranch: string | undefined
): Promise<LoreWorkspaceTaskFolder> {
  if (baseBranch) {
    throw new Error(
      'A Lore workspace starts at the project’s current revision; it cannot take a base branch'
    )
  }
  // Lore makes the workspace's folder, not the folder that holds it.
  await mkdir(dirname(candidates[0].path), { recursive: true })
  const created = await getLoreProcessClient(repositoryPath).call(
    'createLoreInstance',
    repositoryPath,
    candidates
  )
  return { taskFolderRoot: created.path, loreRepositoryPath: repositoryPath }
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
