import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import { isLoreWorkspace } from '../../../../../../shared/lore/lore-workspace'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'

type WorktreeRepoRef = Pick<Worktree, 'repoId' | 'taskFolderRoot' | 'taskFolderMembers'>

/** A Lore workspace owns a working copy, which deleting it deletes with its uncommitted changes. */
export function isLoreWorkspaceDelete(
  repoMap: ReadonlyMap<string, Repo>,
  worktree: WorktreeRepoRef | null | undefined
): boolean {
  if (!worktree) {
    return false
  }
  const repo = repoMap.get(worktree.repoId)
  return repo ? isLoreWorkspace(repo, worktree) : false
}

/** A folder workspace whose removal keeps every file on disk. */
export function isFolderWorkspaceDelete(
  repoMap: ReadonlyMap<string, Repo>,
  worktree: WorktreeRepoRef | null | undefined
): boolean {
  if (!worktree) {
    return false
  }
  const repo = repoMap.get(worktree.repoId)
  return repo ? isFolderRepo(repo) && !isLoreWorkspace(repo, worktree) : false
}

export function countFolderWorkspaceDeletes(
  repoMap: ReadonlyMap<string, Repo>,
  worktrees: readonly WorktreeRepoRef[]
): number {
  return worktrees.filter((item) => isFolderWorkspaceDelete(repoMap, item)).length
}

export function countLoreWorkspaceDeletes(
  repoMap: ReadonlyMap<string, Repo>,
  worktrees: readonly WorktreeRepoRef[]
): number {
  return worktrees.filter((item) => isLoreWorkspaceDelete(repoMap, item)).length
}

type DeleteRemovalScope = 'folder' | 'lore' | 'mixed' | 'loreMixed' | 'git'

function getDeleteRemovalScope(
  deleteCount: number,
  folderDeleteCount: number,
  loreDeleteCount: number
): DeleteRemovalScope {
  if (loreDeleteCount > 0) {
    return loreDeleteCount === deleteCount ? 'lore' : 'loreMixed'
  }
  if (deleteCount > 0 && folderDeleteCount === deleteCount) {
    return 'folder'
  }
  return folderDeleteCount > 0 && folderDeleteCount < deleteCount ? 'mixed' : 'git'
}

// Templates use <target/> (filled with the workspace name) or <target>…</target> and <descendants>…</descendants>.
function getBatchDeleteDescription(
  count: number,
  scope: DeleteRemovalScope,
  t: Translate = translate
): string {
  if (scope === 'folder') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchFolder',
      'Remove <target>{{count}} workspaces</target> from Orca. Project folders on disk will not be deleted.',
      {
        count,
        defaultValue_one:
          'Remove <target>{{count}} workspace</target> from Orca. Project folders on disk will not be deleted.'
      }
    )
  }
  if (scope === 'lore') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchLore',
      'Deletes <target>{{count}} workspaces</target> and their folders from disk, with any uncommitted changes. Their Lore branches are kept.',
      {
        count,
        defaultValue_one:
          'Deletes <target>{{count}} workspace</target> and its folder from disk, with any uncommitted changes. Its Lore branch is kept.'
      }
    )
  }
  if (scope === 'loreMixed') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchLoreMixed',
      'Deletes <target>{{count}} workspaces</target>. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.',
      {
        count,
        defaultValue_one:
          'Deletes <target>{{count}} workspace</target>. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
      }
    )
  }
  if (scope === 'mixed') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchMixed',
      'Remove <target>{{count}} workspaces</target> from Orca. Git worktrees will also be removed from git and disk; folder workspaces will only remove the Orca workspace entry.',
      {
        count,
        defaultValue_one:
          'Remove <target>{{count}} workspace</target> from Orca. Git worktrees will also be removed from git and disk; folder workspaces will only remove the Orca workspace entry.'
      }
    )
  }
  return t(
    'auto.components.sidebar.DeleteWorktreeDialog.removeBatchGit',
    'Deletes {{count}} worktrees and their branches (kept if unmerged).',
    {
      count,
      defaultValue_one: 'Deletes {{count}} worktree and its branch (kept if unmerged).'
    }
  )
}

export function getDeleteWorktreeDialogCopy(
  args: {
    isBatchDelete: boolean
    worktreeCount: number
    folderWorkspaceDeleteCount: number
    loreWorkspaceDeleteCount: number
    isFolderWorkspaceDelete: boolean
    isLoreWorkspaceDelete: boolean
  },
  t: Translate = translate
): {
  targetClassName: string
  description: string
  mainWorktreeBlocker: string
} {
  return {
    targetClassName: args.isBatchDelete
      ? 'font-medium text-foreground'
      : 'break-all font-medium text-foreground',
    description: args.isBatchDelete
      ? getBatchDeleteDescription(
          args.worktreeCount,
          getDeleteRemovalScope(
            args.worktreeCount,
            args.folderWorkspaceDeleteCount,
            args.loreWorkspaceDeleteCount
          ),
          t
        )
      : args.isLoreWorkspaceDelete
        ? t(
            'auto.components.sidebar.DeleteWorktreeDialog.deleteSingleLoreWorkspace',
            'Deletes this workspace’s folder from disk, with any uncommitted changes. Its Lore branch is kept.'
          )
        : args.isFolderWorkspaceDelete
          ? t(
              'auto.components.sidebar.DeleteWorktreeDialog.removeSingleFolderFromOrca',
              'Removes it from Orca. The folder on disk is kept.'
            )
          : t(
              'auto.components.sidebar.DeleteWorktreeDialog.deleteSingleWorktreeAndBranch',
              'Deletes this workspace from disk. Merged branches are deleted too.'
            ),
    mainWorktreeBlocker: args.isFolderWorkspaceDelete
      ? t(
          'auto.components.sidebar.DeleteWorktreeDialog.removeFolderProjectInstead',
          'Remove the folder project instead of deleting this workspace.'
        )
      : t(
          'auto.components.sidebar.DeleteWorktreeDialog.gitBlocksMainWorktree',
          'Git does not allow removing the main worktree.'
        )
  }
}

export function getDeleteWorktreeLineageDialogDescription(
  args: {
    childWorkspaceCount: number
    deleteTargets: readonly WorktreeRepoRef[]
    repoMap: ReadonlyMap<string, Repo>
  },
  t: Translate = translate
): string {
  const count = args.childWorkspaceCount
  const scope = getDeleteRemovalScope(
    args.deleteTargets.length,
    countFolderWorkspaceDeletes(args.repoMap, args.deleteTargets),
    countLoreWorkspaceDeletes(args.repoMap, args.deleteTargets)
  )
  if (scope === 'lore') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenLore',
      'Deletes this workspace and {{count}} children from disk, with any uncommitted changes. Lore branches are kept.',
      {
        count,
        defaultValue_one:
          'Deletes this workspace and {{count}} child from disk, with any uncommitted changes. Lore branches are kept.'
      }
    )
  }
  if (scope === 'loreMixed') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenLoreMixed',
      'Removes this workspace and {{count}} children from Orca. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.',
      {
        count,
        defaultValue_one:
          'Removes this workspace and {{count}} child from Orca. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
      }
    )
  }
  if (scope === 'folder') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenFolder',
      'Removes this workspace and {{count}} children from Orca. Folders on disk are kept.',
      {
        count,
        defaultValue_one:
          'Removes this workspace and {{count}} child from Orca. Folders on disk are kept.'
      }
    )
  }
  if (scope === 'mixed') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenMixed',
      'Removes this workspace and {{count}} children from Orca. Git worktrees and merged branches are deleted from disk; folder workspaces stay on disk.',
      {
        count,
        defaultValue_one:
          'Removes this workspace and {{count}} child from Orca. Git worktrees and merged branches are deleted from disk; folder workspaces stay on disk.'
      }
    )
  }
  return t(
    'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenGit',
    'Deletes this workspace and {{count}} children from disk. Merged branches are deleted too.',
    {
      count,
      defaultValue_one:
        'Deletes this workspace and {{count}} child from disk. Merged branches are deleted too.'
    }
  )
}

export function getDeleteWorktreeDialogTitle(
  args: {
    isBatchDelete: boolean
    deleteAllLineage: boolean
    name: string
    worktreeCount: number
    childWorkspaceCount: number
  },
  t: Translate = translate
): string {
  const { name } = args
  if (args.isBatchDelete) {
    return t('worktree.delete.batchTitle', 'Delete {{count}} workspaces?', {
      count: args.worktreeCount
    })
  }
  return t('worktree.delete.singleTitle', 'Delete {{name}}?', { name })
}
