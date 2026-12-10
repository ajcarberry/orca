import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

/** A delete that holds Lore workspaces: only them, or with Git worktrees, other folder workspaces, or both. */
export type LoreDeleteScope = 'lore' | 'loreGit' | 'loreFolder' | 'loreMixed'

const LORE_DELETE_SCOPES: readonly string[] = ['lore', 'loreGit', 'loreFolder', 'loreMixed']

export function isLoreDeleteScope(scope: string): scope is LoreDeleteScope {
  return LORE_DELETE_SCOPES.includes(scope)
}

/** Null when the delete holds no Lore workspace. */
export function getLoreDeleteScope(
  deleteCount: number,
  folderDeleteCount: number,
  loreDeleteCount: number
): LoreDeleteScope | null {
  if (loreDeleteCount === 0) {
    return null
  }
  const gitDeleteCount = deleteCount - folderDeleteCount - loreDeleteCount
  if (gitDeleteCount > 0) {
    return folderDeleteCount > 0 ? 'loreMixed' : 'loreGit'
  }
  return folderDeleteCount > 0 ? 'loreFolder' : 'lore'
}

// Templates use <target>…</target>, filled with the workspace count.
export function getLoreBatchDeleteDescription(
  count: number,
  scope: LoreDeleteScope,
  t: Translate = translate
): string {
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
  if (scope === 'loreGit') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchLoreGit',
      'Deletes <target>{{count}} workspaces</target> from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.',
      {
        count,
        defaultValue_one:
          'Deletes <target>{{count}} workspace</target> from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.'
      }
    )
  }
  if (scope === 'loreFolder') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeBatchLoreFolder',
      'Deletes <target>{{count}} workspaces</target>. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.',
      {
        count,
        defaultValue_one:
          'Deletes <target>{{count}} workspace</target>. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
      }
    )
  }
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

export function getLoreWithChildrenDeleteDescription(
  count: number,
  scope: LoreDeleteScope,
  t: Translate = translate
): string {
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
  if (scope === 'loreGit') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenLoreGit',
      'Deletes this workspace and {{count}} children from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.',
      {
        count,
        defaultValue_one:
          'Deletes this workspace and {{count}} child from disk, with any uncommitted changes. Lore branches are kept; merged Git branches are deleted.'
      }
    )
  }
  if (scope === 'loreFolder') {
    return t(
      'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenLoreFolder',
      'Deletes this workspace and {{count}} children. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.',
      {
        count,
        defaultValue_one:
          'Deletes this workspace and {{count}} child. Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
      }
    )
  }
  return t(
    'auto.components.sidebar.DeleteWorktreeDialog.removeWithChildrenLoreMixed',
    'Deletes this workspace and {{count}} children. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.',
    {
      count,
      defaultValue_one:
        'Deletes this workspace and {{count}} child. Git worktrees and Lore workspaces are deleted from disk with any uncommitted changes; other folder workspaces stay on disk.'
    }
  )
}
