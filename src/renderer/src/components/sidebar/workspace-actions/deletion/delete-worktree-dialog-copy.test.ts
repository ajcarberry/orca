import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  countFolderWorkspaceDeletes,
  countLoreWorkspaceDeletes,
  getDeleteWorktreeDialogCopy,
  getDeleteWorktreeLineageDialogDescription
} from './delete-worktree-dialog-copy'

function repo(id: string, kind: Repo['kind']): Repo {
  return { id, path: `/work/${id}`, displayName: id, badgeColor: '', addedAt: 1, kind }
}

const repoMap = new Map(
  [repo('app', 'git'), repo('notes', 'folder'), repo('game', 'lore')].map((item) => [item.id, item])
)
const git = { repoId: 'app' }
const folder = { repoId: 'notes' }
const lore = { repoId: 'game', taskFolderRoot: '/work/workspaces/agent' }

type Target = typeof git | typeof folder | typeof lore

function batchDescription(targets: Target[]): string {
  return getDeleteWorktreeDialogCopy({
    isBatchDelete: true,
    worktreeCount: targets.length,
    folderWorkspaceDeleteCount: countFolderWorkspaceDeletes(repoMap, targets),
    loreWorkspaceDeleteCount: countLoreWorkspaceDeletes(repoMap, targets),
    isFolderWorkspaceDelete: false,
    isLoreWorkspaceDelete: false
  }).description
}

function withChildrenDescription(targets: Target[]): string {
  return getDeleteWorktreeLineageDialogDescription({
    childWorkspaceCount: targets.length - 1,
    deleteTargets: targets,
    repoMap
  })
}

describe('Deleting Lore workspaces with others', () => {
  it('says what happens to each kind the batch holds, and nothing of a kind it does not', () => {
    expect(batchDescription([lore, git])).toBe(
      'Deletes <target>2 workspaces</target> from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.'
    )
    expect(batchDescription([lore, folder])).toBe(
      'Deletes <target>2 workspaces</target>. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
    )
    expect(batchDescription([lore, git, folder])).toBe(
      'Deletes <target>3 workspaces</target>. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
    )
  })

  it('says the same for a workspace and its children, in the same voice', () => {
    expect(withChildrenDescription([lore, git])).toBe(
      'Deletes this workspace and 1 child from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.'
    )
    expect(withChildrenDescription([lore, folder, folder])).toBe(
      'Deletes this workspace and 2 children. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
    )
    expect(withChildrenDescription([lore, git, folder])).toBe(
      'Deletes this workspace and 2 children. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
    )
  })
})
