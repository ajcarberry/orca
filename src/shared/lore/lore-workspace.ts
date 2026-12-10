import { getRepoExecutionHostId, LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import { isLoreRepo } from '../repository/repo-kind'
import type { LoreVcsSettings } from './lore-vcs-settings'

type WorkspaceFolder = { taskFolderRoot?: string; taskFolderMembers?: unknown }

/**
 * A workspace of a local Lore project with its own Lore working copy at `taskFolderRoot`. It has
 * no member checkouts; one that has them is a task folder, whatever its project's kind.
 */
export function isLoreWorkspace<Folder extends WorkspaceFolder>(
  repo: Parameters<typeof isLoreRepo>[0] & Parameters<typeof getRepoExecutionHostId>[0],
  folder: Folder | undefined
): folder is Folder & { taskFolderRoot: string } {
  return (
    isLoreRepo(repo) &&
    getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
    Boolean(folder?.taskFolderRoot) &&
    folder?.taskFolderMembers === undefined
  )
}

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
