import { isLoreRepo } from '../repository/repo-kind'

type WorkspaceFolder = { taskFolderRoot?: string; taskFolderMembers?: unknown }

/**
 * A workspace of a Lore project with its own Lore working copy at `taskFolderRoot`. It has no
 * member checkouts; one that has them is a task folder, whatever its project's kind.
 */
export function isLoreWorkspace<Folder extends WorkspaceFolder>(
  repo: Parameters<typeof isLoreRepo>[0],
  folder: Folder | undefined
): folder is Folder & { taskFolderRoot: string } {
  return (
    isLoreRepo(repo) && Boolean(folder?.taskFolderRoot) && folder?.taskFolderMembers === undefined
  )
}
